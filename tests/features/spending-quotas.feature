Feature: Earning quota tracking and Rewards fallback
  As a user with capped earning categories
  I want to track spend against my quarterly, monthly, and annual caps
  So that Rewards automatically falls back to my next-best card once a cap is full

  Scenario: Marking Freedom Flex quarterly cap full inline falls back from 7x to uncapped 3x Dining
    Given the rewards date is "2026-11-15"
    And I have added the "Chase Freedom Flex" card
    When I navigate to the "Dashboard"
    Then I should see "Dining" in the best card section with "Chase Freedom Flex" and "7x" multiplier
    And the "Dining" recommendation should show inline quota progress "Q4 2026: $0 / $1,500"
    When I click "Mark full" on the "Dining" inline quota
    Then I should see "Dining" in the best card section with "Chase Freedom Flex" and "3x" multiplier
    And the "Dining" recommendation should show the cap-full note for "Chase Freedom Flex"
    And I should see "Groceries" in the best card section with "Chase Freedom Flex" and "1x" multiplier
    And I should see "Drugstores" in the best card section with "Chase Freedom Flex" and "3x" multiplier

  Scenario: Multi-Freedom instance fallback switches to the second card and navigates to it
    Given the rewards date is "2026-11-15"
    And my wallet has two Chase Freedom cards nicknamed "Freedom #1" (1111) and "Freedom #2" (2222)
    And I have added the "American Express Gold" card
    When I navigate to the "Dashboard"
    Then I should see "Groceries" in the best card section with "Chase Freedom (Freedom #1 ••1111)" and "5x" multiplier
    When I click "Mark full" on the "Groceries" inline quota
    Then I should see "Groceries" in the best card section with "Chase Freedom (Freedom #2 ••2222)" and "5x" multiplier
    And the "Groceries" recommendation should show the cap-full note for "Chase Freedom (Freedom #1 ••1111)"
    When I click the "Groceries" recommendation row
    Then I should be on the card detail page for "Freedom #2"
    When I mark the "rotating-quarterly" quota full on the card detail page
    And I navigate to the "Dashboard"
    Then I should see "Groceries" in the best card section with "American Express Gold" and "4x" multiplier

  Scenario: Independent annual pools on Blue Cash Everyday only exclude the capped category
    Given the rewards date is "2026-06-15"
    And I have added the "Amex Blue Cash Everyday" card
    When I view the card detail for "Amex Blue Cash Everyday"
    Then I should see the earning quotas section with pool "us-supermarkets" showing "$0 / $6,000"
    When I enter "6000" for the "us-supermarkets" quota and save
    Then the "us-supermarkets" quota should show the "Cap Full" badge
    When I navigate to the "Cards"
    Then the "Amex Blue Cash Everyday" card tile should show quota badge "1/3 caps full"
    When I navigate to the "Dashboard"
    Then I should see "Groceries" in the best card section with "Amex Blue Cash Everyday®" and "1x" multiplier
    And I should see "Gas" in the best card section with "Amex Blue Cash Everyday®" and "3x" multiplier
    And I should see "Online Shopping" in the best card section with "Amex Blue Cash Everyday®" and "3x" multiplier

  Scenario: Quarterly spending quota resets automatically on quarter rollover
    Given the rewards date is "2026-12-31"
    And I have added the "Chase Freedom" card
    When I navigate to the "Dashboard"
    Then I should see "Groceries" in the best card section with "Chase Freedom" and "5x" multiplier
    When I click "Mark full" on the "Groceries" inline quota
    Then I should see "Groceries" in the best card section with "Chase Freedom" and "1x" multiplier
    When the PWA resumes on "2027-01-01"
    Then I should see "Groceries" in the best card section with "Chase Freedom" and "5x" multiplier
    And the "Groceries" recommendation should show inline quota progress "Q1 2027: $0 / $1,500"

  Scenario: JSON backup export and restore preserves spending quotas
    Given the rewards date is "2026-11-15"
    And I have added the "Chase Freedom" card
    When I view the card detail for "Chase Freedom"
    And I enter "900" for the "rotating-quarterly" quota and save
    And I navigate to the "Cards"
    When I open the settings menu
    And I open data transfer
    And I export a JSON backup
    When I clear the saved data
    And I choose the exported JSON backup
    And I replace the device data with the backup
    And I navigate to the "Dashboard"
    Then the "Groceries" recommendation should show inline quota progress "Q4 2026: $900 / $1,500"

  Scenario: Open inline quota editor closes cleanly on quarter rollover without overwriting new period
    Given the rewards date is "2026-12-31"
    And I have added the "Chase Freedom" card
    When I navigate to the "Dashboard"
    And I open the inline quota editor on "Groceries" and type "1200" without saving
    And the PWA resumes on "2027-01-01"
    Then the inline quota editor on "Groceries" should be closed
    And the "Groceries" recommendation should show inline quota progress "Q1 2027: $0 / $1,500"

  Scenario: Bilt Obsidian bonus category selector scopes 3x rate to Dining or Grocery only
    Given the rewards date is "2026-06-15"
    And I have added the "Bilt Obsidian Card" card
    When I view the card detail for "Bilt Obsidian Card"
    And I select "Grocery" as the Bilt Obsidian 3x bonus category
    Then I should see the earning quotas section with pool "grocery" showing "$0 / $25,000"
    When I enter "25000" for the "grocery" quota and save
    And I navigate to the "Dashboard"
    Then I should see "Groceries" in the best card section with "Bilt Obsidian Card" and "1x" multiplier
    And I should see "Dining" in the best card section with "Bilt Obsidian Card" and "1x" multiplier

  Scenario: Writing a quota for a deleted card does not create an orphan row
    Given the rewards date is "2026-11-15"
    And I have added the "Chase Freedom" card
    And I have added the "American Express Gold" card
    When I delete the "Chase Freedom" card and attempt a stale quota write for it
    Then the database should have 0 spending quotas
    When I navigate to the "Cards"
    And I open the settings menu
    And I open data transfer
    And I export a JSON backup
    And I clear the saved data
    And I choose the exported JSON backup
    And I replace the device data with the backup
    Then I should see "American Express Gold" on the cards page

  Scenario: Updating Ink Cash opening date reconciles active anniversary quota rows
    Given the rewards date is "2026-12-20"
    And my wallet has a "Chase Ink Business Cash" opened on "2025-07-15"
    When I view the card detail for "Chase Ink Business Cash"
    And I mark the "gas-restaurants" quota full on the card detail page
    And I update the "Chase Ink Business Cash" opening date to "2025-07-16"
    Then the "gas-restaurants" quota should show the "Cap Full" badge
    When I navigate to the "Dashboard"
    Then I should see "Gas" in the best card section with "Chase Ink Business Cash" and "1x" multiplier

  Scenario: Boundary-day opening date correction reconciles overlapping prior anniversary row
    Given the rewards date is "2027-07-15"
    And my wallet has a "Chase Ink Business Cash" opened on "2026-07-15"
    And the "Chase Ink Business Cash" card has a maxed "gas-restaurants" quota in period "anniv-2026-07-15"
    When I update the "Chase Ink Business Cash" opening date to "2026-07-16"
    And I view the card detail for "Chase Ink Business Cash"
    Then the "gas-restaurants" quota should show the "Cap Full" badge
    When I navigate to the "Dashboard"
    Then I should see "Gas" in the best card section with "Chase Ink Business Cash" and "1x" multiplier

  Scenario: Writing a quota with a stale periodKey rejects and writes nothing
    Given the rewards date is "2027-01-01"
    And I have added the "Chase Freedom" card
    Then writing a quota for "Chase Freedom" with stale periodKey "2026-Q4" should fail without saving

  Scenario: Stale UI action after midnight rollover rejects with toast and writes nothing
    Given the rewards date is "2026-12-31"
    And I have added the "Chase Freedom" card
    When I navigate to the "Dashboard"
    Then the "Groceries" recommendation should show inline quota progress "Q4 2026: $0 / $1,500"
    When the underlying effective date advances to "2027-01-01" without re-rendering
    And I click "Mark full" on the "Groceries" inline quota
    Then I should see the toast message "Quota period changed"
    And the database should have 0 spending quotas
