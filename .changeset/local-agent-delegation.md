---
"@larkxai/react-native": minor
---

Add `localAgent` so an on-device agent can delegate to another registered agent. The child run is durable, and a recovered parent reuses a completed child result. Cancelling the parent also drives an active local child to a terminal status. A child blocked for reconciliation stays blocked. This is a minor release from 0.4.1, so the published SDK becomes 0.5.0 when the existing release workflow is run. This change does not publish it.
