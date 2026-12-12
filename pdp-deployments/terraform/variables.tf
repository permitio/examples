variable "permit_api_key" {
  description = "The environment API key the PDP connects with. Set it with TF_VAR_permit_api_key."
  type        = string
  sensitive   = true

  validation {
    condition     = length(trimspace(var.permit_api_key)) > 0
    error_message = "Set permit_api_key, for example with TF_VAR_permit_api_key."
  }
}

variable "control_plane_url" {
  description = "The Permit API the PDP fetches its policy from (PDP_CONTROL_PLANE)."
  type        = string
  default     = "https://api.permit.io"
}

variable "kubeconfig_path" {
  description = "The kubeconfig file the Helm provider reads the cluster connection from."
  type        = string
  default     = "~/.kube/config"
}

variable "kube_context" {
  description = "The kubeconfig context to deploy to. null uses the file's current context."
  type        = string
  default     = null
}

variable "namespace" {
  description = "The namespace the PDP is installed in. Terraform creates it."
  type        = string
  default     = "pdp"
}

variable "pdp_image_tag" {
  description = "The permitio/pdp-v2 image tag."
  type        = string
  default     = "0.9.17"
}
