#!/usr/bin/env bash
# Adds Google sign-in to the deployed Atlas home without echoing the secret.
# Run in your own terminal: bash infra/atlas/set-google-auth.sh
set -euo pipefail
rg=${ATLAS_RG:-rg-my-atlas}
app=${ATLAS_APP:-atlas-home}

read -rp "Google OAuth client ID: " client_id
read -rsp "Google OAuth client secret (hidden): " client_secret
echo
[[ $client_id == *.apps.googleusercontent.com && -n $client_secret ]] || { echo "Unexpected client ID/secret format" >&2; exit 1; }

az containerapp secret set -g "$rg" -n "$app" --secrets "google-auth-secret=$client_secret" -o none
unset client_secret
az containerapp auth google update -g "$rg" -n "$app" --client-id "$client_id" \
  --client-secret-name google-auth-secret --yes -o none
az containerapp auth update -g "$rg" -n "$app" --redirect-provider google -o none
echo "Google sign-in enabled. Microsoft backup: https://<host>/.auth/login/aad"
