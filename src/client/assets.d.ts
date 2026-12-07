// Pictures bundled into the client as data URLs (see scripts/build.mjs).
declare module '*.webp' {
  const src: string;
  export default src;
}
