# Video Farm

A serverless platform that turns a topic into a narrated, illustrated YouTube video, with a person approving the idea, the script and the result. TypeScript end to end: nine AWS services, a Vue dashboard and an FFmpeg render machine.

## How It Works

```mermaid
flowchart LR
  A[Channel and art style] --> B[AI pitches ideas]
  B -->|you approve| C[Research and script]
  C -->|you approve| D[Images and narration]
  D --> E[EC2 FFmpeg render]
  E -->|you review| F[Drive archive and publish]
```

## At a Glance

| | |
| --- | --- |
| Architecture | 9 independent SST v4 apps, one shared HTTP API, EventBridge, Step Functions, SQS |
| Data | DynamoDB and S3, owned per service; no service reads another's data |
| AI | Text, image and speech models through OpenRouter, selectable per pipeline step |
| Rendering | One on-demand EC2 machine per stage, stops after 15 idle minutes |
| Stack | TypeScript (strict), Node 24, AWS Lambda, Cognito, Vue 3, Tailwind |
| Quality gates | Type check, lint, architecture layer check, secret scan, 1,500+ unit tests |
| Delivery | GitHub Actions with OIDC: `dev`, then `live` |
| Cost per video | $0.29 for a 1-minute video (measured); about $1.30 of AI for 8 minutes (estimated) |

## Highlights

- **Isolation that is checked, not promised:** each service has its own IAM permissions boundary, cross-service calls come from one typed list, and tests and `layer-check` fail on anything else.
- **Long work without idle cost:** Step Functions waits for the render machine with a task token; leases and a dead-letter queue recover lost jobs.
- **Money is bounded:** a spend cap per video and an AWS budget with alerts.
- **A person stays in control:** nothing is rendered or published without approval.

## Repository

| Path | Content |
| --- | --- |
| [services/](services/README.md) | The nine backend services, each with its own README |
| [packages/](packages/README.md) | Shared contracts, runtime, AI providers and tests |
| [apps/web/](apps/web/) | Dashboard |
| [docs/SHOWCASE.md](docs/SHOWCASE.md) | Design decisions, costs and trade-offs |
| [docs/SETUP.md](docs/SETUP.md) | Deploying it yourself |
| [diargram/](diargram/README.md) | Architecture diagrams |

More: [models and prices](docs/MODELS.md), [render machine](docs/RENDER-FLEET.md), [runbook](docs/RUNBOOK.md), [CI IAM](docs/CI-IAM.md).
