import type { APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { StatusCodes } from "http-status-codes";
import { ERROR_HTTP_STATUS, type ApiResponse, type LayerResponse } from "@vf/shared";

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

export function layerErrorToHttp<R>(
  response: Extract<LayerResponse<R>, { ok: false }>,
): APIGatewayProxyStructuredResultV2 {
  const statusCode = ERROR_HTTP_STATUS[response.error.type] ?? StatusCodes.INTERNAL_SERVER_ERROR;
  return toHttpResponse(statusCode, response.error.message, null);
}
