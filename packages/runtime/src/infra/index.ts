// Infra helpers for SST/Pulumi stacks (not re-exported from root @vf/runtime)
import { buildBucketPolicy, createServiceAssetsBucket } from "@vf/runtime/infra/assetsBucket.infra";
import type { LifecycleRuleSpec } from "@vf/runtime/infra/assetsBucket.infra";
import { buildCorsConfiguration, createServiceHttpApi } from "@vf/runtime/infra/httpApi.infra";
import type {
  EventRuleConfig,
  HttpApiCorsConfiguration,
  PublicHttpRoute,
  ServiceHttpApiConfig,
} from "@vf/runtime/infra/httpApi.types";
import { attachServiceRoutes } from "@vf/runtime/infra/serviceRoutes.infra";
import type { ServiceRoutesArgs } from "@vf/runtime/infra/serviceRoutes.infra";

export { attachServiceRoutes, buildBucketPolicy, buildCorsConfiguration, createServiceAssetsBucket, createServiceHttpApi };
export type {
  EventRuleConfig,
  HttpApiCorsConfiguration,
  LifecycleRuleSpec,
  PublicHttpRoute,
  ServiceHttpApiConfig,
  ServiceRoutesArgs,
};
