Feature: Bilt Card 2.0 family
  As a card rewards user
  I want accurate Bilt consumer card products and shared eligibility rules
  So that my card history and product-change decisions remain correct

  Scenario: Bilt cards are present and filterable
    Given I am on the "Catalog" page
    When I click the "Bilt" filter button
    Then I should see 3 cards in the catalog
    And I should see "Bilt Blue Card"
    And I should see "Bilt Obsidian Card"
    And I should see "Bilt Palladium Card"

  Scenario: Add Bilt Palladium from the catalog
    Given I am on the "Catalog" page
    When I add the "Bilt Palladium Card" card
    And I navigate to the "Cards"
    Then I should see "Bilt Palladium Card" on the cards page

  Scenario: Zero-spend Bilt welcome bonus is immediately earned
    Given I have added the "Bilt Blue Card" card
    Then I should see "Bonus Earned!" on the detail page
    And I should not see "$0 / $0" on the detail page
    And I should not see "Expired" on the detail page

  Scenario: Palladium additional welcome benefit is rendered and persisted
    Given I am on the "Catalog" page
    When I click on the "Bilt Palladium Card" card in the catalog
    Then I should see "$300 Bilt Cash upon approval" on the detail page
    When I click "Add This Card"
    And I reload the page
    Then I should see "$300 Bilt Cash upon approval" on the detail page
    And I should see "Bilt Gold status" on the detail page

  Scenario: Bilt cards share family identifiers and welcome history rule
    Given I am on the "Catalog" page
    Then Bilt cards should share the "bilt-card-2.0" family
    And the Bilt welcome rule should affect all three Bilt cards

  Scenario: Bilt Card 2.0 is outside generic product changes
    Given I have added the "Bilt Blue Card" card
    When I view the card detail for "Bilt Blue Card"
    And I click "Upgrade / Downgrade"
    Then I should see "No other cards from Bilt are available for product change in the catalog."

  Scenario: Direct Bilt product changes are rejected
    Given I have added the "Bilt Blue Card" card
    When I attempt a direct product change to "Bilt Obsidian Card"
    Then the direct product change should be rejected without mutating the account

  Scenario: 2027 Bilt annual credits replace hotel credits for new accounts
    Given I am on the "Catalog" page
    When I click on the card "Bilt Obsidian Card"
    Then I should see "$100 Annual Bilt Cash" perk
    And I should not see "$100 Bilt Travel Hotel Credit" perk
    And the "$100 Annual Bilt Cash" perk description should mention "Legacy Election"
  Scenario: 2027 Palladium annual Bilt Cash replaces hotel credit for new accounts
    Given I am on the "Catalog" page
    When I click on the card "Bilt Palladium Card"
    Then I should see "$600 Annual Bilt Cash" perk
    And I should not see "$400 Bilt Travel Hotel Credit" perk
    And the "$600 Annual Bilt Cash" perk description should mention "replacing the former $200"

  Scenario: Pre-2027 Palladium keeps legacy benefits until its 2027 anniversary
    Given I have added the "Bilt Palladium Card" card
    And the saved "Bilt Palladium Card" card was opened on "2026-07-01"
    When the app syncs catalog perks
    Then the saved "bilt-palladium-hotel-credit" perk count should be 1
    And the saved "bilt-palladium-cash" perk count should be 1
    And the saved "bilt-palladium-annual-cash" perk count should be 0

  Scenario: Palladium opened in 2027 gets the $600 annual Bilt Cash instead of legacy benefits
    Given I have added the "Bilt Palladium Card" card
    And the saved "Bilt Palladium Card" card was opened on "2027-01-01"
    When the app syncs catalog perks
    Then the saved "bilt-palladium-annual-cash" perk count should be 1
    And the saved "bilt-palladium-hotel-credit" perk count should be 0
    And the saved "bilt-palladium-cash" perk count should be 0

  Scenario: Anniversary Bilt Cash renews on the card anniversary, not January 1
    Given the perk calendar uses "America/New_York" at "2027-07-01T17:00:00Z"
    And I have added the "Bilt Palladium Card" card
    And the saved "Bilt Palladium Card" card was opened on "2027-07-01"
    When the app syncs catalog perks
    Then the saved "bilt-palladium-annual-cash" perk should be "unused" with period "2027-07-01" to "2028-06-30"
    Given the saved "bilt-palladium-annual-cash" perk is marked used
    When the perk clock moves to "2028-01-02T17:00:00Z" without lifecycle cleanup
    And the app refreshes expired perks
    Then the saved "bilt-palladium-annual-cash" perk should be "used" with period "2027-07-01" to "2028-06-30"
    When the perk clock moves to "2028-07-01T00:30:00Z" without lifecycle cleanup
    And the app refreshes expired perks
    Then the saved "bilt-palladium-annual-cash" perk should be "used" with period "2027-07-01" to "2028-06-30"
    When the perk clock moves to "2028-07-01T17:00:00Z" without lifecycle cleanup
    And the app refreshes expired perks
    Then the saved "bilt-palladium-annual-cash" perk should be "unused" with period "2028-07-01" to "2029-06-30"

  Scenario: Leap-day anniversary clamps to February 28 and restores February 29
    Given the perk calendar uses "America/New_York" at "2028-02-29T17:00:00Z"
    And I have added the "Bilt Palladium Card" card
    And the saved "Bilt Palladium Card" card was opened on "2028-02-29"
    When the app syncs catalog perks
    Then the saved "bilt-palladium-annual-cash" perk should be "unused" with period "2028-02-29" to "2029-02-27"
    Given the saved "bilt-palladium-annual-cash" perk is marked used
    When the perk clock moves to "2029-02-28T17:00:00Z" without lifecycle cleanup
    And the app refreshes expired perks
    Then the saved "bilt-palladium-annual-cash" perk should be "unused" with period "2029-02-28" to "2030-02-27"
    When the perk clock moves to "2031-02-28T17:00:00Z" without lifecycle cleanup
    And the app refreshes expired perks
    Then the saved "bilt-palladium-annual-cash" perk should be "unused" with period "2031-02-28" to "2032-02-28"
    Given the saved "bilt-palladium-annual-cash" perk is marked used
    When the perk clock moves to "2032-02-28T17:00:00Z" without lifecycle cleanup
    And the app refreshes expired perks
    Then the saved "bilt-palladium-annual-cash" perk should be "used" with period "2031-02-28" to "2032-02-28"
    When the perk clock moves to "2032-02-29T17:00:00Z" without lifecycle cleanup
    And the app refreshes expired perks
    Then the saved "bilt-palladium-annual-cash" perk should be "unused" with period "2032-02-29" to "2033-02-27"
