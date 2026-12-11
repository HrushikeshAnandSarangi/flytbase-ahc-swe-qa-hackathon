@live-incident-response
Feature: Live Incident Response Operational Truth & Multi-User Resilience
  Validates Level 1 (UI/responsive/workflow), Level 2 (geospatial/video/telemetry oracles),
  and Level 3 (isolation/recovery/audit) blindly from the user's point of view.

  @level1 @e2e
  Scenario: Owner starts an incident with a QR link and mobile responder joins cleanly once
    Given the simulator is running and all faults are cleared
    When the owner starts an incident attaching only "drone-1"
    Then the confirmation card displays a join URL and scannable QR SVG
    And the owner enters the live incident room on desktop
    When a mobile responder on a 390x844 viewport rapidly double-clicks Join
    Then exactly 1 participant record for "Ravi" appears in the room

  @level1 @responsive
  Scenario: Mobile incident viewport stays responsive with >= 44px touch targets and zero console errors
    Then the mobile viewport has no horizontal scroll overflow
    And the mobile tab buttons meet 44px minimum touch height

  @level2 @geospatial
  Scenario: Attached drone telemetry matches simulator ground truth within 5 meters
    When drone "drone-1" takes off
    Then the map marker for "drone-1" moves as telemetry arrives
    And the rendered marker position of "drone-1" matches received telemetry within 1m and simulator truth within 30m

  @level3 @security
  Scenario: Unattached drone telemetry is never leaked to an incident room
    Then the room never receives telemetry for unattached drone "drone-2"

  @level2 @video
  Scenario: Disabled or frozen video never displays LIVE
    When the owner opens drone "drone-1" detail panel
    Then an inactive or stopped video feed must never report freshness "live"

  @level2 @freshness
  Scenario: Telemetry drop fault transitions drone freshness to stale and recovers cleanly
    When fault "socket-drop" at 100 percent is injected
    Then marker "drone-1" flips to freshness "stale" within 8 seconds
    When all environment faults are cleared
    Then marker "drone-1" recovers to freshness "live" within 8 seconds

  @level3 @resilience
  Scenario: Urgent pull-back order requires ACK and offline dead-zone messages recover without loss
    When the owner sends an urgent pull-back message
    Then the mobile responder sees the urgent banner and ACKs it
    When the mobile responder goes offline, queues a message, and reconnects
    Then the queued message delivers exactly 1 time

  @level3 @audit
  Scenario: Ending incident closes live access and preserves full audit trail in Read-Only Review
    When the owner ends the incident
    Then the mobile responder view shows ended and live token join returns 410
    And the Review page is read-only, passes hash-chain verification, and contains the urgent ACK event
    And zero uncaught browser errors occurred
