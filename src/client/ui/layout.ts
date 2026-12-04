// The stylesheet's breakpoints, for the code that frames the island around the panels.
export const SIDEWAYS = '(max-height: 520px) and (min-width: 600px)';
export const UPRIGHT = '(max-width: 860px) and (min-height: 521px), (max-width: 599px)';

export const matches = (query: string) => window.matchMedia(query).matches;
