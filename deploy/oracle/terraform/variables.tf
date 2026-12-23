variable "oci_profile" {
  description = "Profile in ~/.oci/config that holds your API key."
  type        = string
  default     = "DEFAULT"
}

variable "region" {
  description = "Your home region, e.g. ap-mumbai-1. Always Free ARM machines only run there."
  type        = string
}

variable "tenancy_ocid" {
  description = "Tenancy OCID (the `tenancy=` line in ~/.oci/config)."
  type        = string
}

variable "compartment_ocid" {
  description = "Compartment to create everything in. Empty = the root compartment (the tenancy)."
  type        = string
  default     = ""
}

variable "ssh_public_key_path" {
  description = "Public key that may sign in as the `ubuntu` user."
  type        = string
  default     = "~/.ssh/id_ed25519.pub"
}

variable "ssh_allowed_cidr" {
  description = "Addresses allowed to SSH in, e.g. \"203.0.113.7/32\" for just your own IP."
  type        = string

  validation {
    condition     = can(cidrhost(var.ssh_allowed_cidr, 0))
    error_message = "Use CIDR notation, e.g. 203.0.113.7/32."
  }
}

variable "name" {
  description = "Prefix for resource names and the server's hostname."
  type        = string
  default     = "buildpulse"
}

# Always Free allows 4 OCPUs and 24 GB in total across all A1 machines.
variable "ocpus" {
  type    = number
  default = 2

  validation {
    condition     = var.ocpus >= 1 && var.ocpus <= 4
    error_message = "Always Free allows 1 to 4 OCPUs."
  }
}

variable "memory_in_gbs" {
  type    = number
  default = 12

  validation {
    condition     = var.memory_in_gbs >= 6 && var.memory_in_gbs <= 24
    error_message = "Use 6 to 24 GB (24 GB is the Always Free limit)."
  }
}

# Always Free includes 200 GB of block storage in total; 50 GB is the minimum.
variable "boot_volume_size_in_gbs" {
  type    = number
  default = 100

  validation {
    condition     = var.boot_volume_size_in_gbs >= 50 && var.boot_volume_size_in_gbs <= 200
    error_message = "Use 50 to 200 GB."
  }
}

variable "availability_domain_index" {
  description = "Try 1 or 2 if you get \"Out of host capacity\" (regions with one domain only have 0)."
  type        = number
  default     = 0
}
