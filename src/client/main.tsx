import { render } from 'preact';
import { App } from './ui/app.tsx';

const start = () => render(<App />, document.getElementById('settled')!);

// Number seals are painted on canvas, so give the fonts a moment to arrive.
Promise.race([
  Promise.all([document.fonts.load("700 64px 'Fredoka'"), document.fonts.load("800 32px 'Nunito'")]),
  new Promise((resolve) => setTimeout(resolve, 1800)),
]).then(start, start);
