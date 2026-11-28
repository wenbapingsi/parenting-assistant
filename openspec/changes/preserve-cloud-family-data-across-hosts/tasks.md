## Implementation and verification

- [ ] Start with an empty deployment, configure synthetic credentials and upload synthetic originals through the existing application.
- [ ] Replace the application on the same host and verify continued access to the persisted data and configuration.
- [ ] Pause writes on A, restore the complete state to an independent B, and verify through normal application entry points that the family can read and write, download identical originals and cite the same knowledge version.
- [ ] Exercise an incomplete restore and verify that the source remains authoritative and member traffic stays off B until the missing state is reconciled.
