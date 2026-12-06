export type SerialsTab = 'subscriptions' | 'gifts';

export function isSerialsTab(value: string | null): value is SerialsTab {
  return value === 'subscriptions' || value === 'gifts';
}
