output "pdp_url" {
  description = "The PDP's address inside the cluster. Set it as the PDP URL in your SDK."
  value       = "http://permitio-pdp.${helm_release.pdp.namespace}.svc.cluster.local:7766"
}
