output "public_ip" {
  value = oci_core_instance.app.public_ip
}

output "ssh" {
  value = "ssh ubuntu@${oci_core_instance.app.public_ip}"
}

output "mailpit_inbox" {
  description = "Run this, then open http://localhost:8025"
  value       = "ssh -N -L 8025:localhost:8025 ubuntu@${oci_core_instance.app.public_ip}"
}
