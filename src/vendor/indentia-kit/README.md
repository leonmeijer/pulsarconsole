# Indentia Kit subset

These controls come from `@indentia/ui` 0.21.0, revision `a5601544c9b7056821da755ae45364673e1f3952`, under `src/kit`. Pulsar Console ships the small subset it uses so a standalone checkout builds without the private workspace or registry.

The Tailwind bridge comes from `styles/theme.css`. The console maps the tokens to its active palette. The local icon adapter uses Lucide, and `chart-kit.ts` contains only the colour helpers from `chart-kit.tsx`.
