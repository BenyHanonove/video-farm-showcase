// AWS SSM read of the render worker AMI setting
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Without an AMI no worker starts, so lifecycles that wait for a rendered video cannot pass
export function renderSkipReason(amiValue: string): string | false {
  return amiValue === "unconfigured" ? "no render AMI: /vf/dev/production/render-ami-id is unconfigured" : false;
}

// Read the dev setting and return the skip reason, or false to run
export async function readRenderSkipReason(region: string): Promise<string | false> {
  const res = await new SSMClient({ region }).send(new GetParameterCommand({ Name: "/vf/dev/production/render-ami-id" }));
  if (!res.Parameter?.Value) throw new Error("Missing SSM parameter /vf/dev/production/render-ami-id");
  return renderSkipReason(res.Parameter.Value);
}
