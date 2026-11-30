import { useEffect } from 'react';
import { t } from '@/i18n/en';

/**
 * Names the browser tab after the screen ("Settings · TypeNote"). Screen
 * readers announce the title when the route changes (WCAG 2.4.2), and the
 * tab and history list show which screen is which. Undefined while loading:
 * the app name alone.
 */
export function useDocumentTitle(name: string | undefined): void {
  useEffect(() => {
    document.title = name ? t.app.documentTitle(name) : t.app.name;
  }, [name]);
}
