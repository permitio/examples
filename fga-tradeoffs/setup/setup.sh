#!/bin/sh
# Applies terraform/main.tf to the Permit environment of PERMIT_API_KEY, then exits. Safe to run
# again: Terraform keeps its state in /state. Without that state, an environment that already has
# the visit resource is left as it is.
set -eu

: "${PERMIT_API_KEY:?Set PERMIT_API_KEY in .env (copy .env.example)}"
api_url="${PERMIT_API_URL:-https://api.permit.io}"
state_path="${TERRAFORM_STATE_PATH:-/state/terraform.tfstate}"

permit_get() {
  wget -q -O - --header "Authorization: Bearer $PERMIT_API_KEY" "$api_url$1"
}

json_field() {
  printf '%s' "$1" | sed -n "s/.*\"$2\": *\"\([^\"]*\)\".*/\1/p"
}

if [ ! -f "$state_path" ]; then
  if ! scope="$(permit_get /v2/api-key/scope)"; then
    echo "setup: could not read the API key's scope from $api_url." >&2
    echo "setup: check PERMIT_API_KEY and PERMIT_API_URL in .env." >&2
    exit 1
  fi
  project="$(json_field "$scope" project_id)"
  environment="$(json_field "$scope" environment_id)"
  if [ -z "$project" ] || [ -z "$environment" ]; then
    echo "setup: PERMIT_API_KEY must be an environment-level key (Settings > API Keys)." >&2
    exit 1
  fi
  if permit_get "/v2/schema/$project/$environment/resources/visit" >/dev/null 2>&1; then
    echo "setup: this environment already has a visit resource, and there is no Terraform state"
    echo "setup: for it at $state_path. Leaving the policy as it is. To apply terraform/main.tf from"
    echo "setup: scratch, use a fresh environment."
    exit 0
  fi
fi

export TF_VAR_permit_api_key="$PERMIT_API_KEY"
export TF_VAR_permit_api_url="$api_url"
terraform -chdir=terraform init -input=false -lockfile=readonly -backend-config="path=$state_path"
terraform -chdir=terraform apply -input=false -auto-approve
echo "setup: the policy is in place."
