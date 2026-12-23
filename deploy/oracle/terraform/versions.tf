terraform {
  required_version = ">= 1.5"

  required_providers {
    oci = {
      source  = "oracle/oci"
      version = ">= 6.0, < 8.0"
    }
    local = {
      source  = "hashicorp/local"
      version = "~> 2.5"
    }
  }
}

# Signs in with the API key in ~/.oci/config (see README.md, step 1).
provider "oci" {
  config_file_profile = var.oci_profile
  region              = var.region
}
