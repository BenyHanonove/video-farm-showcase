// HTTP subject: response formatting, route dispatching, input validation, job envelope parsing, and router types
import {
  boundedString,
  DEFAULT_MAX_BODY_BYTES,
  mergePathParams,
  parseJsonBody,
  parseLimit,
  pathId,
  requireTimestamp,
  type InputResult,
  type JsonBodyResult,
} from "@vf/runtime/http/src/httpInput.validation";
import {
  parseJobEnvelope,
  type JobEnvelope,
  type JobEnvelopeResult,
  type JobEnvelopeRules,
  type JobServiceName,
} from "@vf/runtime/http/src/jobEnvelope.helper";
import { layerErrorToHttp, toHttpResponse } from "@vf/runtime/http/src/response.http";
import { createHttpRouter } from "@vf/runtime/http/src/router.http";
import type {
  HttpMethod,
  HttpRouterOptions,
  JobEventEnvelope,
  RouteDefinition,
  RouteRequest,
} from "@vf/runtime/http/src/types/router.types";

export {
  boundedString,
  createHttpRouter,
  DEFAULT_MAX_BODY_BYTES,
  layerErrorToHttp,
  mergePathParams,
  parseJobEnvelope,
  parseJsonBody,
  parseLimit,
  pathId,
  requireTimestamp,
  toHttpResponse,
};
export type {
  HttpMethod,
  HttpRouterOptions,
  InputResult,
  JobEnvelope,
  JobEnvelopeResult,
  JobEnvelopeRules,
  JobEventEnvelope,
  JobServiceName,
  JsonBodyResult,
  RouteDefinition,
  RouteRequest,
};
