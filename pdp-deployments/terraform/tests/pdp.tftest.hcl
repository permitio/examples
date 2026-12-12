# Runs with `terraform test`: a mocked Helm provider, so no cluster and no Permit key are needed.
mock_provider "helm" {}

variables {
  permit_api_key = "test-environment-key"
}

run "installs_the_pinned_chart_and_image" {
  command = plan

  assert {
    condition     = helm_release.pdp.repository == "https://permitio.github.io/PDP"
    error_message = "The chart must come from https://permitio.github.io/PDP."
  }

  assert {
    condition     = helm_release.pdp.chart == "pdp" && helm_release.pdp.version == "0.0.6"
    error_message = "The release must install chart pdp 0.0.6."
  }

  assert {
    condition     = helm_release.pdp.namespace == "pdp" && helm_release.pdp.create_namespace
    error_message = "The release must create and use the pdp namespace by default."
  }

  assert {
    condition = anytrue([
      for s in helm_release.pdp.set : s.name == "pdp.image.tag" && s.value == "0.9.17"
    ])
    error_message = "The PDP image tag must be pinned to 0.9.17."
  }

  assert {
    condition = anytrue([
      for s in nonsensitive(helm_release.pdp.set_sensitive) :
      s.name == "pdp.ApiKey" && s.value == "test-environment-key"
    ])
    error_message = "The API key must reach the chart through set_sensitive."
  }

  assert {
    condition = anytrue([
      for s in helm_release.pdp.set :
      s.name == "pdp.pdpEnvs[0].value" && s.value == "https://api.permit.io"
    ])
    error_message = "The PDP must connect to https://api.permit.io by default."
  }

  assert {
    condition     = output.pdp_url == "http://permitio-pdp.pdp.svc.cluster.local:7766"
    error_message = "pdp_url must point at the chart's Service in the release namespace."
  }
}

run "follows_the_control_plane_variable" {
  command = plan

  variables {
    control_plane_url = "http://permit.internal:8000"
  }

  assert {
    condition = anytrue([
      for s in helm_release.pdp.set :
      s.name == "pdp.pdpEnvs[0].value" && s.value == "http://permit.internal:8000"
    ])
    error_message = "control_plane_url must reach the PDP as PDP_CONTROL_PLANE."
  }
}

run "follows_the_namespace_variable" {
  command = plan

  variables {
    namespace = "authz"
  }

  assert {
    condition     = output.pdp_url == "http://permitio-pdp.authz.svc.cluster.local:7766"
    error_message = "pdp_url must follow the namespace variable."
  }
}

run "rejects_an_empty_api_key" {
  command = plan

  variables {
    permit_api_key = "  "
  }

  expect_failures = [var.permit_api_key]
}
