# EC2 release safety

Install the current deployment scripts, production Compose file, and systemd unit on the host before using this workflow. Existing instances need the same backup group membership and directory permissions as `ec2-bootstrap.sh`. The deployment user must belong to `devsphere-backup` with GID 10001 by default. If the GID changes, update `BACKUP_READER_GID` and the container group together. Start a new login session after changing group membership.

Set the GitHub environment secret `AWS_EC2_KNOWN_HOSTS` to the verified OpenSSH known_hosts entry for the configured host. Verify its fingerprint through an independent trusted channel. The runner validates this host key before sending a short-lived package read token to Docker over SSH. The deployment user needs read access to both GHCR packages through that token.

## Release checks

The CD job passes both Buildx digests to `deploy.sh --published`. Compose must resolve both references. The script starts the data stores and scanner, runs `backup-postgres.sh` against the production PostgreSQL container, and checks the fresh encrypted dump against its SHA-256 file in `BACKUP_HOST_DIR`. A missing, stale, corrupt, or failed backup stops database setup and the rollout. Run regular restore drills separately to establish recoverability.

Before application startup the script records the prior container image IDs in `.deploy-previous-state`. It checks the running application image IDs against the published references and performs edge health checks. The systemd unit reads `.deploy-images` after a successful rollout so a service restart retains the selected release. Keep both state files local to the host.

## Rollback

The automated rollback checks the deployment run ID to avoid using a snapshot from a previous run. Manual recovery uses `infra/aws/deploy.sh --rollback`. Keep the old backend, frontend and nginx images on the host until the rollback window ends. Rollback uses their recorded local image IDs and fails if an image is missing. It preserves the database and current configuration. Assess schema compatibility and follow the database recovery procedure if the previous application cannot run against a migrated schema.
