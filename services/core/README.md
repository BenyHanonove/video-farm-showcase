# `core`: the shared foundation

Deployed first. It owns what every service needs, and has no business logic.

| Resource | Purpose |
| --- | --- |
| Cognito user pool and `auth-guard` trigger | A single allowed user; everyone else is rejected at sign up and sign in |
| HTTP API and JWT authorizer | One base URL for all services |
| EventBridge bus and archive | Events between services |
| SNS topics and AWS Budget | Error and spend alerts |
| SSM defaults | Default models and limits |

Other services read these through SSM parameters under `/vf/<stage>/`.
