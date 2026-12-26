targetScope = 'resourceGroup'

param location string = 'westus2'
@minLength(3)
@maxLength(10)
param prefix string = 'atlas'
@description('Private Azure Container Registry name in this resource group; build/push the code-only image before deployment.')
param registryName string
@description('Immutable image digest, e.g. registry.azurecr.io/atlas@sha256:...')
param webImage string
@description('Immutable Python worker image digest.')
param workerImage string
@description('Entra tenant containing the owner and a single-tenant app registration.')
param tenantId string
@description('Owner object ID in that tenant; a personal Microsoft account must be represented there.')
param ownerObjectId string
param authClientId string
@secure()
@description('Entra application credential, NOT a Plaid credential. Supplied through an approved secure deployment mechanism.')
param authClientSecret string
@description('Keep false for initial rollout; enable only after auth and owner-denial checks are validated.')
param enablePublicIngress bool = false
@description('Starts suspended. Enable only after approved data/token migration and a verified manual run.')
param enableSchedule bool = false
@description('Optional Google OAuth client ID. When set, Google becomes the default sign-in; Microsoft stays at /.auth/login/aad.')
param googleClientId string = ''
@secure()
param googleClientSecret string = ''
@description('Owner Google account subject (numeric "sub"). Easy Auth admits any Google user; the app enforces this ID.')
param googleOwnerSubject string = ''
@secure()
@description('HMAC key for the mobile Face ID lock (at least 32 characters). Empty disables the lock.')
param unlockSecret string = ''
@secure()
@description('Postgres connection string for Focus, Life, and Finance. Empty keeps them in Blob storage.')
param databaseUrl string = ''
@secure()
@description('Shared bearer token authenticating atlas-home to the internal atlas-finance-worker HTTP service. Empty keeps interactive runs on the Container Apps Job.')
param workerToken string = ''
@description('JSON array of registered passkeys [{id, publicKey}] (public keys, not secrets). Register at /unlock.')
param passkeys string = ''
@description('Optional HTTPS Plaid webhook URL (https://<host>/finance/webhook) registered on new and updated Plaid Items.')
param webhookUrl string = ''
@description('Turn on the Muse MCP endpoint at /api/mcp. It answers 503 until this is true and at least one Muse token is set.')
param enableMuseMcp bool = false
@secure()
@description('Muse bearer token (at least 32 characters) that can only read the Life overview and today\'s prep stats. Empty disables read-only access.')
param museReadToken string = ''
@secure()
@description('Muse bearer token (at least 32 characters, different from the other Muse tokens) that can also add and complete Life records. Empty disables writes.')
param museWriteToken string = ''
@secure()
@description('Muse bearer token (at least 32 characters, different from the other Muse tokens) that can only read the coarse spending pace. Empty disables Finance access.')
param museFinanceToken string = ''

var google = !empty(googleClientId)

var suffix = uniqueString(resourceGroup().id)
var storageName = '${prefix}${suffix}'
var readerRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1')
var writerRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
var vaultReaderRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4633458b-17de-408a-b874-0445c86b69e6')
var vaultWriterRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7')
var jobOperatorRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'b9a307c4-5aa3-4b52-ba60-2b17c136cd7b')
var acrPullRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
}

resource webIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-web'
  location: location
}
resource workerIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-finance-worker'
  location: location
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    supportsHttpsTrafficOnly: true
    minimumTlsVersion: 'TLS1_2'
  }
}
resource blobs 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    isVersioningEnabled: true
    deleteRetentionPolicy: { enabled: true, days: 7 }
    containerDeleteRetentionPolicy: { enabled: true, days: 7 }
  }
}
resource state 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobs
  name: 'finance-state'
  properties: { publicAccess: 'None' }
}
resource published 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobs
  name: 'published'
  properties: { publicAccess: 'None' }
}
resource lifecycle 'Microsoft.Storage/storageAccounts/managementPolicies@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    policy: {
      rules: [{
        name: 'expire-old-finance-versions'
        enabled: true
        type: 'Lifecycle'
        definition: {
          filters: { blobTypes: ['blockBlob'] }
          actions: { version: { delete: { daysAfterCreationGreaterThan: 7 } } }
        }
      }]
    }
  }
}
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: '${prefix}-${suffix}'
  location: location
  properties: {
    tenantId: tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    enablePurgeProtection: true
    softDeleteRetentionInDays: 7
    accessPolicies: []
  }
}

resource webPublicationAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: published
  name: guid(published.id, webIdentity.id, readerRole)
  properties: { principalId: webIdentity.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: readerRole }
}
resource workerPublicationAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: published
  name: guid(published.id, workerIdentity.id, writerRole)
  properties: { principalId: workerIdentity.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: writerRole }
}
resource workerStateAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: state
  name: guid(state.id, workerIdentity.id, writerRole)
  properties: { principalId: workerIdentity.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: writerRole }
}
resource workerSecretsAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, workerIdentity.id, vaultReaderRole)
  properties: { principalId: workerIdentity.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: vaultReaderRole }
}
// Site-initiated connections store new Plaid access tokens.
resource workerSecretsWrite 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, workerIdentity.id, vaultWriterRole)
  properties: { principalId: workerIdentity.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: vaultWriterRole }
}
resource webImageAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, webIdentity.id, acrPullRole)
  properties: { principalId: webIdentity.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: acrPullRole }
}
resource workerImageAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: registry
  name: guid(registry.id, workerIdentity.id, acrPullRole)
  properties: { principalId: workerIdentity.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: acrPullRole }
}

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${prefix}-environment'
  location: location
  properties: {
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
  }
}
resource workerApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${prefix}-finance-worker'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${workerIdentity.id}': {} } }
  properties: {
    managedEnvironmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      secrets: concat(
        empty(databaseUrl) ? [] : [{ name: 'database-url', value: databaseUrl }],
        empty(workerToken) ? [] : [{ name: 'atlas-worker-token', value: workerToken }]
      )
      registries: [{ server: registry.properties.loginServer, identity: workerIdentity.id }]
      ingress: {
        external: false
        targetPort: 8081
        transport: 'http'
        allowInsecure: false
      }
    }
    template: {
      containers: [{
        name: 'finance-worker'
        image: workerImage
        command: ['python', '-m', 'portal.server']
        resources: { cpu: json('0.5'), memory: '1Gi' }
        env: concat([
          { name: 'ATLAS_STORAGE_URL', value: storage.properties.primaryEndpoints.blob }
          { name: 'ATLAS_VAULT_URL', value: vault.properties.vaultUri }
          { name: 'AZURE_CLIENT_ID', value: workerIdentity.properties.clientId }
        ], empty(databaseUrl) ? [] : [{ name: 'DATABASE_URL', secretRef: 'database-url' }], empty(workerToken) ? [] : [{ name: 'ATLAS_WORKER_TOKEN', secretRef: 'atlas-worker-token' }], empty(webhookUrl) ? [] : [{ name: 'ATLAS_WEBHOOK_URL', value: webhookUrl }])
        probes: [
          { type: 'Liveness', httpGet: { path: '/healthz', port: 8081 }, initialDelaySeconds: 10, periodSeconds: 30 }
          { type: 'Readiness', httpGet: { path: '/healthz', port: 8081 }, initialDelaySeconds: 5, periodSeconds: 10 }
        ]
      }]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
  dependsOn: [workerImageAccess, workerPublicationAccess, workerStateAccess, workerSecretsAccess, workerSecretsWrite]
}

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${prefix}-home'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${webIdentity.id}': {} } }
  properties: {
    managedEnvironmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      secrets: concat([{ name: 'atlas-auth-secret', value: authClientSecret }], google ? [{ name: 'google-auth-secret', value: googleClientSecret }] : [], empty(unlockSecret) ? [] : [{ name: 'atlas-unlock-secret', value: unlockSecret }], empty(databaseUrl) ? [] : [{ name: 'database-url', value: databaseUrl }], empty(workerToken) ? [] : [{ name: 'atlas-worker-token', value: workerToken }], empty(museReadToken) ? [] : [{ name: 'atlas-muse-read-token', value: museReadToken }], empty(museWriteToken) ? [] : [{ name: 'atlas-muse-write-token', value: museWriteToken }], empty(museFinanceToken) ? [] : [{ name: 'atlas-muse-finance-token', value: museFinanceToken }])
      registries: [{ server: registry.properties.loginServer, identity: webIdentity.id }]
      ingress: {
        external: enablePublicIngress
        targetPort: 8080
        transport: 'http'
        allowInsecure: false
      }
    }
    template: {
      containers: [{
        name: 'atlas'
        image: webImage
        resources: { cpu: json('0.5'), memory: '1Gi' }
        env: concat([
          { name: 'ATLAS_MODE', value: 'azure' }
          { name: 'ATLAS_AUTH_PROXY', value: 'container-apps-easy-auth' }
          { name: 'ATLAS_TENANT_ID', value: tenantId }
          { name: 'ATLAS_OWNER_OBJECT_ID', value: ownerObjectId }
          { name: 'ATLAS_STORAGE_URL', value: storage.properties.primaryEndpoints.blob }
          { name: 'AZURE_CLIENT_ID', value: webIdentity.properties.clientId }
          { name: 'ATLAS_GOOGLE_SUBJECT', value: googleOwnerSubject }
          { name: 'ATLAS_LINK_JOB_ID', value: resourceId('Microsoft.App/jobs', '${prefix}-finance-sync') }
          { name: 'ATLAS_PASSKEYS', value: passkeys }
        ], empty(unlockSecret) ? [] : [{ name: 'ATLAS_UNLOCK_SECRET', secretRef: 'atlas-unlock-secret' }], empty(databaseUrl) ? [] : [{ name: 'DATABASE_URL', secretRef: 'database-url' }], empty(workerToken) ? [] : [
          { name: 'ATLAS_WORKER_URL', value: 'https://${workerApp.properties.configuration.ingress.fqdn}' }
          { name: 'ATLAS_WORKER_TOKEN', secretRef: 'atlas-worker-token' }
        ], enableMuseMcp ? [{ name: 'ATLAS_MUSE_ENABLED', value: 'true' }] : [], empty(museReadToken) ? [] : [{ name: 'ATLAS_MUSE_READ_TOKEN', secretRef: 'atlas-muse-read-token' }], empty(museWriteToken) ? [] : [{ name: 'ATLAS_MUSE_WRITE_TOKEN', secretRef: 'atlas-muse-write-token' }], empty(museFinanceToken) ? [] : [{ name: 'ATLAS_MUSE_FINANCE_TOKEN', secretRef: 'atlas-muse-finance-token' }])
        probes: [
          { type: 'Liveness', httpGet: { path: '/healthz', port: 8080 }, initialDelaySeconds: 10, periodSeconds: 30 }
          { type: 'Readiness', httpGet: { path: '/healthz', port: 8080 }, initialDelaySeconds: 5, periodSeconds: 10 }
        ]
      }]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
  dependsOn: [webImageAccess, webPublicationAccess]
}
resource auth 'Microsoft.App/containerApps/authConfigs@2024-03-01' = {
  parent: app
  name: 'current'
  properties: {
    platform: { enabled: true }
    globalValidation: {
      unauthenticatedClientAction: 'RedirectToLoginPage'
      redirectToProvider: google ? 'google' : 'azureActiveDirectory'
      // The app manifest and icons carry no data; /finance/webhook verifies Plaid ES256 JWTs; /api/mcp checks its own bearer tokens and answers 503 unless enabled; /api/native/* checks its own device tokens (the native token route also needs ATLAS_NATIVE_SECRET).
      excludedPaths: ['/healthz', '/manifest.webmanifest', '/icon', '/apple-icon', '/finance/webhook', '/api/mcp', '/api/native/*']
    }
    // Long session for the home-screen app; on phones the Face ID lock guards each visit.
    login: { cookieExpiration: { convention: 'FixedTime', timeToExpiration: '30.00:00:00' } }
    httpSettings: { requireHttps: true }
    identityProviders: {
      azureActiveDirectory: {
        enabled: true
        registration: {
          clientId: authClientId
          clientSecretSettingName: 'atlas-auth-secret'
          openIdIssuer: '${az.environment().authentication.loginEndpoint}${tenantId}/v2.0'
        }
        validation: {
          allowedAudiences: [authClientId, 'api://${authClientId}']
          defaultAuthorizationPolicy: {
            allowedPrincipals: { identities: [ownerObjectId] }
          }
        }
      }
      google: {
        enabled: google
        registration: google ? {
          clientId: googleClientId
          clientSecretSettingName: 'google-auth-secret'
        } : null
      }
    }
  }
}

resource job 'Microsoft.App/jobs@2024-03-01' = {
  name: '${prefix}-finance-sync'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${workerIdentity.id}': {} } }
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: enableSchedule ? 'Schedule' : 'Manual'
      replicaTimeout: 1800
      replicaRetryLimit: 0
      secrets: empty(databaseUrl) ? [] : [{ name: 'database-url', value: databaseUrl }]
      registries: [{ server: registry.properties.loginServer, identity: workerIdentity.id }]
      scheduleTriggerConfig: enableSchedule ? {
        cronExpression: '0 * * * *'
        parallelism: 1
        replicaCompletionCount: 1
      } : null
      manualTriggerConfig: !enableSchedule ? {
        parallelism: 1
        replicaCompletionCount: 1
      } : null
    }
    template: {
      containers: [{
        name: 'finance-sync'
        image: workerImage
        command: ['python', '-m', 'portal.worker']
        resources: { cpu: json('0.5'), memory: '1Gi' }
        env: concat([
          { name: 'ATLAS_STORAGE_URL', value: storage.properties.primaryEndpoints.blob }
          { name: 'ATLAS_VAULT_URL', value: vault.properties.vaultUri }
          { name: 'AZURE_CLIENT_ID', value: workerIdentity.properties.clientId }
        ], empty(databaseUrl) ? [] : [{ name: 'DATABASE_URL', secretRef: 'database-url' }], empty(webhookUrl) ? [] : [{ name: 'ATLAS_WEBHOOK_URL', value: webhookUrl }])
      }]
    }
  }
  dependsOn: [workerImageAccess, workerPublicationAccess, workerStateAccess, workerSecretsAccess]
}

output portalUrl string = 'https://${app.properties.configuration.ingress.fqdn}'
output oauthCallback string = 'https://${app.properties.configuration.ingress.fqdn}/.auth/login/aad/callback'
output storageUrl string = storage.properties.primaryEndpoints.blob
output vaultUrl string = vault.properties.vaultUri
output workerName string = job.name
output workerServiceName string = workerApp.name
// The site may start one-off link executions of the sync job, and nothing else.
resource webJobStart 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: job
  name: guid(job.id, webIdentity.id, jobOperatorRole)
  properties: { principalId: webIdentity.properties.principalId, principalType: 'ServicePrincipal', roleDefinitionId: jobOperatorRole }
}
