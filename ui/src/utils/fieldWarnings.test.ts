import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createInstance, type TFunction } from 'i18next';
import de from '../locales/de/translation.json' with { type: 'json' };
import en from '../locales/en/translation.json' with { type: 'json' };
import es from '../locales/es/translation.json' with { type: 'json' };
import fr from '../locales/fr/translation.json' with { type: 'json' };
import type { FieldWarning } from '../types/index.ts';
import {
  apiFieldError,
  createdWithWarningsMessage,
  inlineFieldWarning,
  warningValuesAsList,
  warningsForField,
  fieldWarningText,
} from './fieldWarnings.ts';

type Lang = 'fr' | 'en' | 'de' | 'es';
const LANGS: Lang[] = ['fr', 'en', 'de', 'es'];
const OTHERS = ['9780306406157', '9783161484100'];

const CODES = [
  'isbn_check_digit',
  'isbn_several',
  'isbn_unusable',
  'title_set_record',
  'title_several',
  'publication_date_missing',
  'publication_date_impossible',
  'authors_missing',
  'lang_missing',
  'series_volume_missing',
  'value_truncated',
];

async function tFor(lng: Lang): Promise<TFunction> {
  const i18n = createInstance();
  await i18n.init({
    lng,
    resources: {
      fr: { translation: fr },
      en: { translation: en },
      de: { translation: de },
      es: { translation: es },
    },
    interpolation: { escapeValue: false },
  });
  return i18n.t.bind(i18n);
}

function warning(code: string, field = 'isbn', values: string[] = []): FieldWarning {
  return { field, code, message: `english fallback for ${code}`, values };
}

function axiosError(status: number, data: Record<string, unknown>) {
  return { isAxiosError: true, message: 'Request failed', response: { status, data } };
}

describe('field warning texts', () => {
  it('has a translation for every server code in every locale', async () => {
    for (const lang of LANGS) {
      const t = await tFor(lang);
      for (const code of CODES) {
        const text = fieldWarningText(warning(code, 'isbn', OTHERS), t);
        assert.notEqual(text, `english fallback for ${code}`, `${lang}/${code}`);
        assert.ok(!text.startsWith('fieldWarnings.'), `${lang}/${code}: ${text}`);
      }
    }
  });

  it('says what was kept and lists the other ISBNs, in French', async () => {
    const t = await tFor('fr');
    const eight = Array.from({ length: 8 }, (_, i) => `97800000000${i}0`);
    const text = fieldWarningText(warning('isbn_several', 'isbn', eight), t);
    assert.match(text, /Notice d'ensemble reçue : 8 autres ISBN, probablement d'autres tomes de la série/);
    // The other ISBNs are rendered as a list under the sentence, not glued into it.
    assert.ok(!text.includes(eight[0]));
    assert.equal(warningValuesAsList(warning('isbn_several', 'isbn', eight)), true);
    assert.equal(warningValuesAsList(warning('title_several', 'title', ['a'])), false);
  });

  it('uses the singular for one other ISBN', async () => {
    const t = await tFor('fr');
    assert.match(fieldWarningText(warning('isbn_several', 'isbn', [OTHERS[0]]), t), /1 autre ISBN/);
  });

  it('gives the wrong check digit message the librarian asked for', async () => {
    const t = await tFor('fr');
    assert.equal(
      fieldWarningText(warning('isbn_check_digit'), t),
      "Clé de contrôle incorrecte : vérifiez l'ISBN au dos du livre.",
    );
  });

  it('falls back to the server text for an unknown code', async () => {
    const t = await tFor('fr');
    assert.equal(fieldWarningText(warning('brand_new_code'), t), 'english fallback for brand_new_code');
  });
});

describe('field warning helpers', () => {
  const warnings = [warning('isbn_several', 'isbn', OTHERS), warning('lang_missing', 'lang')];

  it('selects the warnings of one field', () => {
    assert.deepEqual(
      warningsForField(warnings, 'isbn').map((w) => w.code),
      ['isbn_several'],
    );
    assert.deepEqual(warningsForField(undefined, 'isbn'), []);
  });

  it('writes the "à vérifier" label in text, not only with colour', async () => {
    const t = await tFor('fr');
    const line = inlineFieldWarning(warnings, 'isbn', t);
    assert.ok(line?.startsWith('À vérifier : '), line);
    assert.equal(inlineFieldWarning(warnings, 'title', t), undefined);
  });

  it('summarises the warnings after a create', async () => {
    const t = await tFor('fr');
    const message = createdWithWarningsMessage([warning('isbn_check_digit')], t);
    assert.ok(message?.startsWith('Notice créée. À vérifier : '), message ?? '');
    assert.equal(createdWithWarningsMessage([], t), null);
    assert.equal(createdWithWarningsMessage(undefined, t), null);
  });
});

describe('apiFieldError', () => {
  it('maps a 422 that names a field to a translated message next to that field', async () => {
    for (const lang of LANGS) {
      const t = await tFor(lang);
      const result = apiFieldError(
        axiosError(422, {
          code: 'isbn_multiple',
          error: 'Validation Error',
          message: 'Invalid ISBN: 9 ISBNs were found in this field. Enter a single ISBN.',
          field: 'isbn',
        }),
        t,
      );
      assert.equal(result?.field, 'isbn');
      assert.ok(result?.message && !result.message.includes('9 ISBNs were found'), `${lang}`);
      assert.ok(!result?.message.startsWith('errors.'), `${lang}: ${result?.message}`);
    }
  });

  it('reads the French sentence for a glued ISBN', async () => {
    const t = await tFor('fr');
    const result = apiFieldError(
      axiosError(422, { code: 'isbn_multiple', error: 'x', message: 'x', field: 'isbn' }),
      t,
    );
    assert.match(result?.message ?? '', /ISBN invalide ou trop long : plusieurs ISBN détectés/);
  });

  it('keeps the server message when the code has no translation', async () => {
    const t = await tFor('fr');
    const result = apiFieldError(
      axiosError(422, { code: 'new_code', error: 'x', message: 'Server says no', field: 'title' }),
      t,
    );
    assert.deepEqual(result, { field: 'title', message: 'Server says no' });
  });

  it('returns null without a field, on a 5xx, or for a non-API error', async () => {
    const t = await tFor('fr');
    assert.equal(apiFieldError(axiosError(422, { code: 'conflict', message: 'm' }), t), null);
    assert.equal(
      apiFieldError(axiosError(500, { code: 'internal_error', message: 'm', field: 'isbn' }), t),
      null,
    );
    assert.equal(apiFieldError(new Error('boom'), t), null);
  });
});

describe('commercial code warnings', () => {
  it('has an EAN/UPC check-digit text in every locale', async () => {
    for (const lang of LANGS) {
      const t = await tFor(lang);
      const text = fieldWarningText(warning('ean_check_digit'), t);
      assert.notEqual(text, 'english fallback for ean_check_digit', lang);
    }
  });
});
