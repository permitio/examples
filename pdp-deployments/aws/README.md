# Deploy the PDP on AWS ECS Fargate

[`ecs-task-definition.json`](ecs-task-definition.json) is a task definition you can register as it
is, once the placeholders are filled in. It:

- Runs `permitio/pdp-v2:0.9.17` on Fargate (ARM64) with 1 vCPU and 2 GiB of memory.
- Maps container port `7000`, the PDP API that the SDKs send `permit.check()` requests to.
- Reads `PDP_API_KEY` from AWS Secrets Manager, so the key is not in the task definition.
- Marks the container unhealthy when `/healthy` stops answering.
- Sends logs to the CloudWatch Logs group `/ecs/permit-pdp`, creating it on first start.

## Prerequisites

- An ECS cluster with Fargate capacity, and a VPC with subnets your application runs in.
- A Secrets Manager secret holding your environment API key under the JSON key `PDP_API_KEY`:

  ```bash
  aws secretsmanager create-secret --name permit-pdp \
    --secret-string '{"PDP_API_KEY":"<YOUR_PERMIT_API_KEY>"}'
  ```

- A task execution role (`permit-pdp-execution-role` in the file) with the
  `AmazonECSTaskExecutionRolePolicy` managed policy, plus `secretsmanager:GetSecretValue` on the
  secret and `logs:CreateLogGroup`.

## Register and run it

1. In `ecs-task-definition.json`, replace `<ACCOUNT_ID>`, `<REGION>` and `<SECRET_NAME>` (the
   secret's name with the random suffix Secrets Manager added, as in its ARN). Use the role's name
   if it is not `permit-pdp-execution-role`.
2. Register the task definition:

   ```bash
   aws ecs register-task-definition --cli-input-json file://ecs-task-definition.json
   ```

3. Create a service in your cluster, in your application's subnets, with a security group that
   lets only your application reach TCP port `7000`:

   ```bash
   aws ecs create-service --cluster <CLUSTER> --service-name permit-pdp \
     --task-definition permit-pdp --desired-count 1 --launch-type FARGATE \
     --network-configuration 'awsvpcConfiguration={subnets=[<SUBNET_ID>],securityGroups=[<SECURITY_GROUP_ID>],assignPublicIp=DISABLED}'
   ```

   The task pulls the image from Docker Hub, so the subnets need a route out (a NAT gateway), or
   copy the image to ECR and point `image` at it.

## Check it

The service's task reaches `RUNNING` and its health status turns `HEALTHY`:

```bash
aws ecs describe-tasks --cluster <CLUSTER> \
  --tasks "$(aws ecs list-tasks --cluster <CLUSTER> --service-name permit-pdp --query 'taskArns[0]' --output text)" \
  --query 'tasks[0].[lastStatus,healthStatus]'
```

From a host in the same VPC, `curl http://<TASK_PRIVATE_IP>:7000/health` answers HTTP `200` with
`"status": "ok"`. If the task stops, read its log in CloudWatch: an invalid `PDP_API_KEY` stops the
PDP at startup.

## Connect your application

Set the PDP URL in your SDK to `http://<PDP_ADDRESS>:7000`, where `<PDP_ADDRESS>` is how your
application reaches the service: an internal load balancer, or an ECS Service Connect or Cloud Map
name. To call the PDP's OPA directly as well, add container port `8181` to `portMappings`.
