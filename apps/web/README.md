# Dashboard

Vue 3, TypeScript, Tailwind and shadcn-vue. It is where ideas, scripts and videos are approved.

```bash
cp .env.example .env.local   # Cognito client id, stage and API URL
npm ci
npm run dev
```

`src/modules/` has one folder per feature (channels, pitches, production, settings, art styles, insights, auth). Checks: `npm run type-check`, `npm run lint`, `npm run test:unit`, `npm run build`.
