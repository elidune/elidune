//! Build parameterized SQL from a validated [`StatsBuilderBody`].

use crate::error::AppError;
use crate::models::stats_builder::{
    AggregateFunction, FilterOperator, SortDirection, StatsBuilderBody, StatsFilter,
    TimeGranularity,
};

use super::join_graph::{emit_join_sql, resolve_field, resolve_joins, AliasMap, ResolvedField};

/// Built SQL with bind values in order ($1, $2, …).
pub struct BuiltQuery {
    pub data_sql: String,
    pub count_sql: String,
    pub binds: Vec<serde_json::Value>,
}

/// Output column names: Unicode letters, digits and `_`, not starting with a digit.
static OUTPUT_ALIAS_RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
    regex::Regex::new(r"^[\p{L}_][\p{L}\p{N}_]*$").expect("valid output alias regex")
});

/// PostgreSQL truncates identifiers longer than `NAMEDATALEN - 1` bytes.
const MAX_ALIAS_BYTES: usize = 63;

fn validate_alias(alias: &str) -> Result<(), AppError> {
    if alias.len() > MAX_ALIAS_BYTES || !OUTPUT_ALIAS_RE.is_match(alias) {
        return Err(AppError::Validation(format!(
            "Invalid alias '{}': use letters, digits and '_' (max {} bytes), not starting with a digit",
            alias.chars().take(MAX_ALIAS_BYTES).collect::<String>(),
            MAX_ALIAS_BYTES
        )));
    }
    Ok(())
}

/// Quote an SQL identifier (defense in depth; aliases are validated first).
fn quote_ident(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

pub fn build_sql(query: &StatsBuilderBody) -> Result<BuiltQuery, AppError> {
    super::schema::validate_union_field_usage(query)?;
    let entity = root_entity_def(query)?;

    let alias_map = resolve_joins(&query.entity, &query.joins)?;

    let mut binds: Vec<serde_json::Value> = Vec::new();
    let mut bind_idx = 1usize;

    let mut select_parts: Vec<String> = Vec::new();
    // Output column names; `orderBy` may only reference these.
    let mut output_aliases: Vec<String> = Vec::new();

    for sf in &query.select {
        let resolved = resolve_field(&sf.field, &query.entity, &alias_map)?;
        // Without an explicit alias the column is named after the (schema-checked) field.
        let alias = match sf.alias.as_deref() {
            Some(alias) => {
                validate_alias(alias)?;
                alias
            }
            None => sf.field.as_str(),
        };
        match resolved {
            ResolvedField::Physical {
                ref table_alias,
                ref column,
            } => {
                select_parts.push(format!(
                    r#""{}"."{}" AS {}"#,
                    table_alias,
                    column,
                    quote_ident(alias)
                ));
            }
            ResolvedField::Computed { ref expression } => {
                select_parts.push(format!(r#"({}) AS {}"#, expression, quote_ident(alias)));
            }
        }
        output_aliases.push(alias.to_string());
    }

    if let Some(ref tb) = query.time_bucket {
        let resolved = resolve_field(&tb.field, &query.entity, &alias_map)?;
        match resolved {
            ResolvedField::Physical {
                table_alias,
                column,
            } => {
                let trunc = granularity_to_pg(&tb.granularity);
                let default_alias = format!("{}_{}", tb.field.replace('.', "_"), trunc);
                let alias = match tb.alias.as_deref() {
                    Some(alias) => {
                        validate_alias(alias)?;
                        alias
                    }
                    None => default_alias.as_str(),
                };
                select_parts.push(format!(
                    r#"DATE_TRUNC('{}', "{}"."{}") AS {}"#,
                    trunc,
                    table_alias,
                    column,
                    quote_ident(alias)
                ));
                output_aliases.push(alias.to_string());
            }
            ResolvedField::Computed { .. } => {
                return Err(AppError::Validation("timeBucket cannot use a computed field; use a physical date/timestamptz column".into()));
            }
        }
    }

    for agg in &query.aggregations {
        let resolved = resolve_field(&agg.field, &query.entity, &alias_map)?;
        match resolved {
            ResolvedField::Physical {
                table_alias,
                column,
            } => {
                validate_alias(&agg.alias)?;
                let expr = build_agg_expr(&agg.function, &table_alias, &column);
                select_parts.push(format!(r#"{} AS {}"#, expr, quote_ident(&agg.alias)));
                output_aliases.push(agg.alias.clone());
            }
            ResolvedField::Computed { .. } => {
                return Err(AppError::Validation(
                    "aggregations cannot use computed fields; use a physical column".into(),
                ));
            }
        }
    }

    if select_parts.is_empty() {
        return Err(AppError::Validation(
            "Query must include at least one of: select, timeBucket, aggregations".into(),
        ));
    }

    let select_clause = select_parts.join(", ");
    let from_clause = if query.union_with.is_empty() {
        format!(r#"{} AS "{}""#, entity.table, query.entity)
    } else {
        build_union_from_clause(&query.entity, &query.union_with)?
    };
    let join_clause = emit_join_sql(&alias_map);

    let where_clause = build_where_clause(query, &alias_map, &mut binds, &mut bind_idx)?;

    let group_by_clause = build_group_by_clause(query, &alias_map)?;

    let having_clause = if !query.having.is_empty() {
        let conditions = build_having_conditions(
            &query.having,
            &query.aggregations,
            &query.entity,
            &alias_map,
            &mut binds,
            &mut bind_idx,
        )?;
        format!(" HAVING {}", conditions.join(" AND "))
    } else {
        String::new()
    };

    let order_by_clause = if !query.order_by.is_empty() {
        let ob_parts: Vec<String> = query
            .order_by
            .iter()
            .map(|ob| {
                if !output_aliases.contains(&ob.field) {
                    return Err(AppError::Validation(
                        "orderBy must reference a select, timeBucket or aggregation alias".into(),
                    ));
                }
                let dir = match ob.dir.unwrap_or(SortDirection::Asc) {
                    SortDirection::Asc => "ASC",
                    SortDirection::Desc => "DESC",
                };
                Ok(format!("{} {}", quote_ident(&ob.field), dir))
            })
            .collect::<Result<_, AppError>>()?;
        format!(" ORDER BY {}", ob_parts.join(", "))
    } else {
        String::new()
    };

    let limit = query.limit.unwrap_or(1000).min(10_000);
    let offset = query.offset.unwrap_or(0);
    let pagination = format!(" LIMIT {} OFFSET {}", limit, offset);

    let core_sql = format!(
        "SELECT {} FROM {}{}{}{}{}",
        select_clause, from_clause, join_clause, where_clause, group_by_clause, having_clause
    );

    let data_sql = format!("{}{}{}", core_sql, order_by_clause, pagination);

    let count_sql = format!(
        r#"SELECT COUNT(*) AS "__total" FROM ({}) AS __sub"#,
        core_sql
    );

    Ok(BuiltQuery {
        data_sql,
        count_sql,
        binds,
    })
}

fn build_where_clause(
    query: &StatsBuilderBody,
    alias_map: &AliasMap,
    binds: &mut Vec<serde_json::Value>,
    bind_idx: &mut usize,
) -> Result<String, AppError> {
    let mut parts: Vec<String> = Vec::new();
    if !query.filters.is_empty() {
        let conditions =
            build_filter_conditions(&query.filters, &query.entity, alias_map, binds, bind_idx)?;
        parts.push(format!("({})", conditions.join(" AND ")));
    }
    if !query.filter_groups.is_empty() {
        let mut or_groups: Vec<String> = Vec::new();
        for group in &query.filter_groups {
            if group.is_empty() {
                return Err(AppError::Validation(
                    "filterGroups must not contain empty groups".into(),
                ));
            }
            let inner = build_filter_conditions(group, &query.entity, alias_map, binds, bind_idx)?;
            or_groups.push(format!("({})", inner.join(" AND ")));
        }
        parts.push(format!("({})", or_groups.join(" OR ")));
    }
    if parts.is_empty() {
        Ok(String::new())
    } else {
        Ok(format!(" WHERE {}", parts.join(" AND ")))
    }
}

fn root_entity_def(
    query: &StatsBuilderBody,
) -> Result<&'static super::schema::EntityDef, AppError> {
    super::schema::SCHEMA
        .get(query.entity.as_str())
        .ok_or_else(|| AppError::BadRequest(format!("Unknown entity: {}", query.entity)))
}

/// `UNION ALL` of `entity` then each `union_with` peer with aligned columns + `__union_source`.
fn build_union_from_clause(entity: &str, union_with: &[String]) -> Result<String, AppError> {
    let mut branches: Vec<String> = Vec::with_capacity(1 + union_with.len());
    branches.push(entity.to_string());
    branches.extend(union_with.iter().cloned());
    let mut parts: Vec<String> = Vec::with_capacity(branches.len());
    for name in &branches {
        let def = super::schema::SCHEMA.get(name.as_str()).ok_or_else(|| {
            AppError::BadRequest(format!("Unknown union branch entity: {}", name))
        })?;
        let lit = name.replace('\'', "''");
        parts.push(format!(
            r#"SELECT '{}'::text AS __union_source, id, user_id, item_id, date, expiry_at, returned_at, nb_renews, site_id FROM {}"#,
            lit, def.table
        ));
    }
    Ok(format!(
        r#"({}) AS "{}""#,
        parts.join(" UNION ALL "),
        entity
    ))
}

fn granularity_to_pg(g: &TimeGranularity) -> &'static str {
    match g {
        TimeGranularity::Day => "day",
        TimeGranularity::Week => "week",
        TimeGranularity::Month => "month",
        TimeGranularity::Quarter => "quarter",
        TimeGranularity::Year => "year",
    }
}

fn build_agg_expr(func: &AggregateFunction, alias: &str, col: &str) -> String {
    match func {
        AggregateFunction::Count => format!(r#"COUNT("{}"."{}")"#, alias, col),
        AggregateFunction::CountDistinct => format!(r#"COUNT(DISTINCT "{}"."{}")"#, alias, col),
        AggregateFunction::Sum => format!(r#"SUM("{}"."{}")"#, alias, col),
        AggregateFunction::Avg => format!(r#"AVG("{}"."{}")"#, alias, col),
        AggregateFunction::Min => format!(r#"MIN("{}"."{}")"#, alias, col),
        AggregateFunction::Max => format!(r#"MAX("{}"."{}")"#, alias, col),
    }
}

fn build_group_by_clause(
    query: &StatsBuilderBody,
    alias_map: &AliasMap,
) -> Result<String, AppError> {
    let mut gb_parts: Vec<String> = Vec::new();

    for gbf in &query.group_by {
        let resolved = resolve_field(&gbf.field, &query.entity, alias_map)?;
        gb_parts.push(resolved.sql_expr());
    }

    if let Some(ref tb) = query.time_bucket {
        let resolved = resolve_field(&tb.field, &query.entity, alias_map)?;
        match resolved {
            ResolvedField::Physical {
                table_alias,
                column,
            } => {
                let trunc = granularity_to_pg(&tb.granularity);
                let expr = format!(r#"DATE_TRUNC('{}', "{}"."{}")"#, trunc, table_alias, column);
                if !gb_parts.contains(&expr) {
                    gb_parts.push(expr);
                }
            }
            ResolvedField::Computed { .. } => {
                return Err(AppError::Internal(
                    "timeBucket computed field should have been rejected earlier".into(),
                ));
            }
        }
    }

    if gb_parts.is_empty() {
        Ok(String::new())
    } else {
        Ok(format!(" GROUP BY {}", gb_parts.join(", ")))
    }
}

fn build_filter_conditions(
    filters: &[StatsFilter],
    root_entity: &str,
    alias_map: &AliasMap,
    binds: &mut Vec<serde_json::Value>,
    bind_idx: &mut usize,
) -> Result<Vec<String>, AppError> {
    filters
        .iter()
        .map(|f| {
            let resolved = resolve_field(&f.field, root_entity, alias_map)?;
            let qualified = resolved.sql_expr();
            build_condition_sql(&qualified, &f.op, &f.value, binds, bind_idx)
        })
        .collect()
}

fn build_having_conditions(
    having: &[crate::models::stats_builder::HavingFilter],
    aggregations: &[crate::models::stats_builder::StatsAggregation],
    root_entity: &str,
    alias_map: &AliasMap,
    binds: &mut Vec<serde_json::Value>,
    bind_idx: &mut usize,
) -> Result<Vec<String>, AppError> {
    having
        .iter()
        .map(|h| {
            let agg = aggregations
                .iter()
                .find(|a| a.alias == h.field)
                .ok_or_else(|| {
                    AppError::BadRequest(format!(
                        "HAVING references unknown aggregation alias '{}'",
                        h.field
                    ))
                })?;
            let resolved = resolve_field(&agg.field, root_entity, alias_map)?;
            let agg_expr = match resolved {
                ResolvedField::Physical {
                    table_alias,
                    column,
                } => build_agg_expr(&agg.function, &table_alias, &column),
                ResolvedField::Computed { .. } => {
                    return Err(AppError::Validation(
                        "HAVING aggregation must reference a physical column".into(),
                    ));
                }
            };
            build_condition_sql(&agg_expr, &h.op, &h.value, binds, bind_idx)
        })
        .collect()
}

fn build_condition_sql(
    expr: &str,
    op: &FilterOperator,
    value: &serde_json::Value,
    binds: &mut Vec<serde_json::Value>,
    bind_idx: &mut usize,
) -> Result<String, AppError> {
    match op {
        FilterOperator::IsNull => Ok(format!("{} IS NULL", expr)),
        FilterOperator::IsNotNull => Ok(format!("{} IS NOT NULL", expr)),
        FilterOperator::In | FilterOperator::NotIn => {
            let arr = value.as_array().ok_or_else(|| {
                AppError::Validation("Operator 'in' / 'notIn' expects a JSON array value".into())
            })?;
            let placeholders: Vec<String> = arr
                .iter()
                .map(|v| {
                    binds.push(v.clone());
                    let p = format!("${}", *bind_idx);
                    *bind_idx += 1;
                    p
                })
                .collect();
            let kw = if matches!(op, FilterOperator::In) {
                "IN"
            } else {
                "NOT IN"
            };
            Ok(format!("{} {} ({})", expr, kw, placeholders.join(", ")))
        }
        _ => {
            let op_str = match op {
                FilterOperator::Eq => "=",
                FilterOperator::Neq => "!=",
                FilterOperator::Gt => ">",
                FilterOperator::Gte => ">=",
                FilterOperator::Lt => "<",
                FilterOperator::Lte => "<=",
                _ => {
                    return Err(AppError::Internal(
                        "Unexpected filter operator in build_condition_sql".into(),
                    ))
                }
            };
            binds.push(value.clone());
            let c = format!("{} {} ${}", expr, op_str, *bind_idx);
            *bind_idx += 1;
            Ok(c)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::build_sql;
    use crate::models::stats_builder::{
        AggregateFunction, SelectField, SortDirection, StatsAggregation, StatsBuilderBody,
        StatsOrderBy, TimeBucket, TimeGranularity,
    };
    use crate::services::stats::validator::validate;

    fn minimal_union_body() -> StatsBuilderBody {
        StatsBuilderBody {
            entity: "loans".to_string(),
            union_with: vec!["loans_archives".to_string()],
            joins: vec![],
            select: vec![],
            filters: vec![],
            filter_groups: vec![],
            aggregations: vec![StatsAggregation {
                function: AggregateFunction::Count,
                field: "loans.id".to_string(),
                alias: "n".to_string(),
            }],
            group_by: vec![],
            having: vec![],
            time_bucket: None,
            order_by: vec![],
            limit: None,
            offset: None,
        }
    }

    #[test]
    fn union_loans_archives_from_clause_contains_union_all() {
        let q = minimal_union_body();
        let built = build_sql(&q).expect("build_sql");
        assert!(
            built.data_sql.contains("UNION ALL"),
            "data_sql={}",
            built.data_sql
        );
        assert!(built.data_sql.contains(r#"AS "loans""#));
        assert!(built.data_sql.contains("loans_archives"));
        assert!(built.data_sql.contains("__union_source"));
        assert!(
            built.data_sql.contains("site_id"),
            "union projection must expose loans.site_id: {}",
            built.data_sql
        );
    }

    #[test]
    fn union_with_time_bucket_year() {
        let mut q = minimal_union_body();
        q.aggregations.clear();
        q.time_bucket = Some(TimeBucket {
            field: "loans.date".to_string(),
            granularity: TimeGranularity::Year,
            alias: Some("y".to_string()),
        });
        let built = build_sql(&q).expect("build_sql");
        assert!(built.data_sql.contains("DATE_TRUNC"));
        assert!(built.data_sql.contains("UNION ALL"));
    }

    #[test]
    fn union_source_without_union_with_is_rejected() {
        let q = StatsBuilderBody {
            entity: "loans".to_string(),
            union_with: vec![],
            joins: vec![],
            select: vec![SelectField {
                field: "loans.union_source".to_string(),
                alias: Some("src".to_string()),
            }],
            filters: vec![],
            filter_groups: vec![],
            aggregations: vec![StatsAggregation {
                function: AggregateFunction::Count,
                field: "loans.id".to_string(),
                alias: "n".to_string(),
            }],
            group_by: vec![],
            having: vec![],
            time_bucket: None,
            order_by: vec![],
            limit: None,
            offset: None,
        };
        assert!(validate(&q).is_err());
    }

    fn select_body(alias: &str) -> StatsBuilderBody {
        let mut q = minimal_union_body();
        q.union_with.clear();
        q.select = vec![SelectField {
            field: "loans.date".to_string(),
            alias: Some(alias.to_string()),
        }];
        q
    }

    fn assert_rejected(q: &StatsBuilderBody) {
        match build_sql(q) {
            Err(crate::error::AppError::Validation(_)) => {}
            Err(other) => panic!("expected a validation error, got {other:?}"),
            Ok(built) => panic!("expected a validation error, built {}", built.data_sql),
        }
    }

    #[test]
    fn select_alias_with_quote_is_rejected() {
        assert_rejected(&select_body(r#"x", (SELECT 1) AS "y"#));
    }

    #[test]
    fn aggregation_alias_with_quote_is_rejected() {
        let mut q = minimal_union_body();
        q.aggregations[0].alias = r#"n" FROM users --"#.to_string();
        assert_rejected(&q);
    }

    #[test]
    fn time_bucket_alias_with_quote_is_rejected() {
        let mut q = minimal_union_body();
        q.time_bucket = Some(TimeBucket {
            field: "loans.date".to_string(),
            granularity: TimeGranularity::Month,
            alias: Some(r#"m"; DROP TABLE x; --"#.to_string()),
        });
        assert_rejected(&q);
    }

    #[test]
    fn overlong_alias_is_rejected() {
        assert_rejected(&select_body(&"a".repeat(64)));
    }

    #[test]
    fn order_by_unknown_alias_is_rejected() {
        let mut q = minimal_union_body();
        q.order_by = vec![StatsOrderBy {
            field: r#"n" DESC, (SELECT 1) --"#.to_string(),
            dir: None,
        }];
        assert_rejected(&q);
        q.order_by[0].field = "not_an_output".to_string();
        assert_rejected(&q);
    }

    #[test]
    fn order_by_output_alias_is_accepted() {
        let mut q = minimal_union_body();
        q.order_by = vec![StatsOrderBy {
            field: "n".to_string(),
            dir: Some(SortDirection::Desc),
        }];
        let built = build_sql(&q).expect("build_sql");
        assert!(
            built.data_sql.contains(r#"ORDER BY "n" DESC"#),
            "{}",
            built.data_sql
        );
    }

    #[test]
    fn order_by_default_select_alias_is_accepted() {
        let mut q = select_body("d");
        q.select[0].alias = None;
        q.order_by = vec![StatsOrderBy {
            field: "loans.date".to_string(),
            dir: None,
        }];
        build_sql(&q).expect("default alias is the field name");
    }

    #[test]
    fn accented_alias_is_accepted() {
        build_sql(&select_body("prêts_année")).expect("unicode letters are allowed");
    }
}
