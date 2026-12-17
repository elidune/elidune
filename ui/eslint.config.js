import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'src/api/generated/**']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    // Provider + hook in one file is the standard React context pattern.
    // Fast Refresh still remounts the provider; hooks are not components.
    files: ['src/contexts/**/*.{ts,tsx}'],
    rules: {
      'react-refresh/only-export-components': [
        'error',
        {
          allowConstantExport: true,
          allowExportNames: [
            'useAuth',
            'AuthContext',
            'useTheme',
            'useLanguage',
            'LanguageContext',
            'useLibrary',
            'useToast',
            'useBackgroundTasks',
            'useMobileBottomBar',
            'useMobilePageTitle',
            'useMobilePageTitleDisplay',
          ],
        },
      ],
    },
  },
])
