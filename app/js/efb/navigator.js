/* EFB · Map. The Flight Deck map itself, loaded in its embedded mode, which hides
 * the Flight Deck's own bars. One map to maintain, the same telemetry. */

export const NAVIGATOR_SRC = 'index.html?embed=efb';

export async function mount(root) {
  document.body.classList.add('view-map');
  root.innerHTML = `<iframe class="map-frame" src="${NAVIGATOR_SRC}" title="Moving map" allow="fullscreen *"></iframe>`;
  // The map keeps its own theme switch: press it when the EFB changes colours.
  const follow = event => root.querySelector('iframe').contentDocument?.querySelector(`[data-theme-set="${event.detail}"]`)?.click();
  window.addEventListener('stratos:efb-theme', follow);
  return {
    destroy() {
      window.removeEventListener('stratos:efb-theme', follow);
      document.body.classList.remove('view-map');
    },
  };
}
