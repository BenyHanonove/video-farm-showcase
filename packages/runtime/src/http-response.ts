// External AWS Lambda types and HTTP status codes
import type { APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { StatusCodes } from "http-status-codes";

// Shared API response wrapper and error status mapping
import { ERROR_HTTP_STATUS, type ApiResponse, type LayerResponse } from "@vf/shared";

// Format a standard { message, data } JSON HTTP response
export function toHttpResponse<T>(
  statusCode: number,
  message: string,
  data: T | null,
): APIGatewayProxyStructuredResultV2 {
  const body: ApiResponse<T> = { message, data };
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

// Convert a failed LayerResponse into an HTTP error response
export function layerErrorToHttp<R>(
  response: Extract<LayerResponse<R>, { ok: false }>,
): APIGatewayProxyStructuredResultV2 {
  const statusCode = ERROR_HTTP_STATUS[response.error.type] ?? StatusCodes.INTERNAL_SERVER_ERROR;
  return toHttpResponse(statusCode, response.error.message, null);
}
