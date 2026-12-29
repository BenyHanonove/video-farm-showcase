# Testing and Delivery

| Folder | What runs there | Command |
| --- | --- | --- |
| `unit/` | Offline tests, including architecture and security guards | `npm run test:unit` |
| `lifecycles/` | End-to-end flows against a deployed `dev` stage | `npm run test:e2e -- --stage dev` |
| `pipeline/` | Layer check, secret scan, deploy and cleanup | `npm run layer-check`, `npm run deploy:stage -- --stage dev` |
| `cli/` | A small API client for the terminal | `npm run vf -- call GET /channels` |
