/** In the single-file build the assets are embedded in the page; otherwise they are ordinary files. */
export const assetUrl = (path: string): string => (window as { __ASSETS?: Record<string, string> }).__ASSETS?.[path] ?? `./${path}`;
