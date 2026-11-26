# NexChat milestones

## Implemented
- Email/password signup and login (not email OTP verification yet)
- Password hashing with bcrypt and JWT-based session authentication
- One-to-one real-time messaging with Socket.IO and MongoDB persistence (latest 100 per conversation)
- Typing indicators, online presence, unread badges and last-message previews
- Modern responsive React interface with light and dark themes
- Dockerfiles, Docker Compose with healthchecks, Nginx reverse proxy (HTTP-only starter)
- GitHub Actions: frontend build, backend syntax check, compose validation, Docker image builds

## Next implementation work (not yet built)
1. Email ownership verification/OTP and password reset with AWS SES.
2. Refresh-token architecture with HttpOnly cookies; better session security, audit logs and account rate limits.
3. Group chat, delivery/read receipts (with server-side unread counts), pagination, upload via S3.
4. One-to-one WebRTC calls, signaling, TURN/STUN and media permission flows.
5. Kubernetes and Helm manifests, Redis adapter for multiple backend replicas (and shared presence), ECR push/deploy pipeline.
6. HTTPS via a domain and TLS, Content-Security-Policy, ingress/load balancer, Kubernetes secrets and AWS IAM.
7. Observability, automated API/integration/e2e tests, backup and restore drills.
8. Terraform-managed temporary EKS cluster, verify deletion and all AWS billing resources.

Never claim the app is production-ready before security review and real-device testing.
