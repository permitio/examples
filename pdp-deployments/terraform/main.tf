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
  ]

  set_sensitive = [
    {
      name  = "pdp.ApiKey"
      value = var.permit_api_key
    },
  ]
}
