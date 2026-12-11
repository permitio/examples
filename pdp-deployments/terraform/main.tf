resource "helm_release" "pdp" {
  name             = "pdp"
  repository       = "https://permitio.github.io/PDP"
  chart            = "pdp"
  version          = "0.0.6"
  namespace        = var.namespace
  create_namespace = true
  wait             = true

  set = [
    {
      name  = "pdp.image.tag"
      value = var.pdp_image_tag
    },
    {
      name  = "pdp.image.pullPolicy"
      value = "IfNotPresent"
    },
    {
      name  = "pdp.pdpEnvs[0].name"
      value = "PDP_CONTROL_PLANE"
    },
    {
      name  = "pdp.pdpEnvs[0].value"
      value = var.control_plane_url
    },
  ]

  set_sensitive = [
    {
      name  = "pdp.ApiKey"
      value = var.permit_api_key
    },
  ]
}
