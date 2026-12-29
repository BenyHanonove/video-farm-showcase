# Services

Nine SST apps, deployed in this order: [core](core/) → [account](account/) → [ai](ai/) → [styles](styles/) → [channels](channels/) → [pitches](pitches/) → [videos](videos/) → [render](render/) → [youtube](youtube/).

Each owns its data. No service has IAM access to another's tables or buckets: it asks by invoking a Lambda (the allowed calls are listed in [serviceCalls.consts.ts](../packages/shared/src/config/src/consts/serviceCalls.consts.ts)) or listens to an event.

## Layout of a Service

| Folder | Holds | May depend on |
| --- | --- | --- |
| `api/` | HTTP entry, one file per route | application, domain |
| `application/` | Commands (change state), queries (read only), async jobs | domain |
| `domain/` | Rules and Zod schemas, no AWS | nothing else |
| `infrastructure/` | Repositories and calls to AWS and other services | domain, application |
| `internal/` | The Lambdas other services are allowed to invoke | |
| `infra/` | Infrastructure as code | |

The layers are separate Lambdas, and `npm run layer-check` fails on a forbidden import.
