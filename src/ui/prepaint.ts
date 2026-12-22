/**
 * The script that stamps the stored theme onto `<html>` before first paint.
 *
 * It has to run before the browser paints anything, which means before the
 * bundle loads -- so it cannot import the theme store, and the validation
 * below is deliberately a duplicate of `createTheme`'s. Keep the two in step:
 * if they disagree, a corrupt stored value paints one theme and the store
 * swaps it a moment after hydration, which is the exact flash this exists to
 * prevent.
 *
 * Astro can emit the return value inline:
 *
 *     <script is:inline set:html={prepaint('site_theme')}></script>
 *
 * SvelteKit's app.html is static and cannot call a function, so a SvelteKit
 * app keeps a literal copy in its own app.html. That duplication is real; the
 * README carries the canonical snippet.
 */
export function prepaint(key: string): string {
  return `try{var t=localStorage.getItem(${JSON.stringify(key)});if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t)}}catch(e){}`;
}
