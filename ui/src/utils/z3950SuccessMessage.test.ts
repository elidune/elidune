import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createInstance } from 'i18next';
import de from '../locales/de/translation.json' with { type: 'json' };
import en from '../locales/en/translation.json' with { type: 'json' };
import es from '../locales/es/translation.json' with { type: 'json' };
import fr from '../locales/fr/translation.json' with { type: 'json' };

const resources = {
  fr: { translation: fr },
  en: { translation: en },
  de: { translation: de },
  es: { translation: es },
};

describe('Z39.50 success message with fields to check', () => {
  it('adds the count of fields to check in French, singular and plural', async () => {
    const i18n = createInstance();
    await i18n.init({ lng: 'fr', resources, interpolation: { escapeValue: false } });
    const found = i18n.t('z3950.dataFound');
    assert.equal(
      i18n.t('z3950.dataFoundWithChecks', { count: 3, message: found }),
      'Données trouvées et champs préremplis ! 3 champs à vérifier.',
    );
    assert.equal(
      i18n.t('z3950.dataFoundWithChecks', { count: 1, message: found }),
      'Données trouvées et champs préremplis ! 1 champ à vérifier.',
    );
  });

  it('has the label « ISBN / EAN » and the help « ISBN, EAN ou UPC » in the four locales', async () => {
    for (const lng of ['fr', 'en', 'de', 'es'] as const) {
      const i18n = createInstance();
      await i18n.init({ lng, resources, interpolation: { escapeValue: false } });
      assert.equal(i18n.t('items.isbnEanLabel'), 'ISBN / EAN', lng);
      assert.notEqual(i18n.t('items.isbnEanHelp'), 'items.isbnEanHelp', lng);
      assert.ok(i18n.t('z3950.dataFoundWithChecks', { count: 2, message: 'x' }).includes('2'), lng);
    }
    const frI18n = createInstance();
    await frI18n.init({ lng: 'fr', resources, interpolation: { escapeValue: false } });
    assert.equal(frI18n.t('items.isbnEanHelp'), 'ISBN, EAN ou UPC');
  });
});
