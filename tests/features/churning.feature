Feature: Churning Tracker
  As a user I want to track my churning eligibility across card issuers

  Scenario: View churning page with no cards
    Given I open the app
    When I am on the "Churning" page
    Then I should see "0/5" as the 5/24 count
    And I should see "Under 5/24"

  Scenario: 5/24 counter increments when card added
    Given I have added the "Chase Sapphire Reserve" card
    When I am on the "Churning" page
    Then I should see "1/5" as the 5/24 count
    And I should see "Under 5/24"

  Scenario: Business cards do not count towards 5/24
    Given I have added the "Chase Sapphire Reserve" card
    And I have added the "Chase Ink Business Cash" card
    And I have added the "Amex Blue Business Cash™" card
    When I am on the "Churning" page
    Then I should see "1/5" as the 5/24 count
    And I should see "Under 5/24"

  Scenario: All issuer churning rules are displayed
    Given I open the app
    When I am on the "Churning" page
    Then I should see "Chase" issuer section
    And I should see "Amex" issuer section
    And I should see "Capital One" issuer section
    And I should see "Citi" issuer section
    And I should see "Bilt" issuer section
    And I should see "U.S. Bank" issuer section
    And I should see "Bank of America" issuer section
    And I should see "SKYPASS Family Bonus Eligibility" rule

  Scenario: SKYPASS family history affects welcome-bonus eligibility
    Given I have added the "SKYPASS SkyBlue Visa" card
    When I check bonus eligibility for "SKYPASS Select Visa Signature"
    Then the SKYPASS bonus should be marked ineligible
    And the SKYPASS family history should include "SKYPASS SkyBlue Visa"

  Scenario: SKYPASS family history is shown on the churning page
    Given I have added the "SKYPASS SkyBlue Visa" card
    When I am on the "Churning" page
    Then I should see "SKYPASS bonus ineligible" for U.S. Bank

  Scenario: Over 5/24 shows next eligible date accounting for multiple cards over limit
    Given the churning date is "2026-12-03"
    And my wallet has a "Chase Sapphire Preferred" opened on "2025-01-10"
    And my wallet has a "Chase Freedom Unlimited" opened on "2025-04-20"
    And my wallet has a "American Express Gold" opened on "2025-06-01"
    And my wallet has a "Citi Custom Cash" opened on "2025-09-20"
    And my wallet has a "Capital One Venture" opened on "2026-02-01"
    And my wallet has a "Bilt Blue Card" opened on "2026-05-05"
    When I am on the "Churning" page
    Then I should see "6/5" as the 5/24 count
    And the 5/24 section should show "Next eligible: Apr 20, 2027"
    And the "Chase 5/24" rule should show "Next eligible: Apr 20, 2027"

  Scenario: Amex 2/90 shows next eligible date and 1/5 shows non-date fallback
    Given the churning date is "2026-12-03"
    And my wallet has a "Amex Blue Cash Everyday®" opened on "2026-10-01"
    And my wallet has a "Hilton Honors American Express Card" opened on "2026-11-10"
    When I am on the "Churning" page
    Then the "2/90 Rule" rule should show "Next eligible: Dec 30, 2026"
    Given my wallet has a "Amex Blue Cash Preferred®" opened on "2020-01-01"
    And my wallet has a "Hilton Honors American Express Surpass Card" opened on "2021-01-01"
    And my wallet has a "Delta SkyMiles Gold Amex" opened on "2022-01-01"
    When I am on the "Churning" page
    Then the "1/5 Rule" rule should show "Close 1 Amex card to become eligible"

  Scenario: Capital One 1/6 shows next eligible date and 48-month rule requires earned bonus history
    Given the churning date is "2026-12-03"
    And my wallet has a "Capital One Venture X" opened on "2026-08-31"
    When I am on the "Churning" page
    Then the "1/6 Rule" rule should show "Next eligible: Feb 28, 2027"
    And the "48-Month Rule" rule in "Capital One" should not show "Next eligible"
    And the "48-Month Rule" rule in "Capital One" should not show "Bonus receipt date needed"
    Given my wallet has a completed welcome bonus for "Capital One Venture X" on "2026-11-15"
    When I am on the "Churning" page
    Then the "48-Month Rule" rule in "Capital One" should show "Bonus receipt date needed"
    And the "48-Month Rule" rule in "Capital One" should show "earliest ~Nov 15, 2030"

  Scenario: Bank of America 2/3/4 scopes its summary and Atmos Business qualifies entity history
    Given the churning date is "2026-12-03"
    And my wallet has a "Atmos Rewards Ascent Visa Signature" opened on "2026-03-01"
    And my wallet has a "Atmos Rewards Summit Visa Infinite" opened on "2026-11-01"
    And my wallet has a "Atmos Rewards Ascent Visa Signature" opened on "2026-11-15"
    And my wallet has a "Atmos Rewards Visa Signature Business" opened on "2026-06-01"
    When I am on the "Churning" page
    Then I should see "Over reported 2/3/4" for Bank of America
    And I should see "Reported 2/3/4 personal limit clears: Mar 1, 2027" for Bank of America
    And the "Reported 2/3/4 Approval Limits" rule should show "Next eligible: Mar 1, 2027"
    And the "Atmos Business Application and Welcome Offer" rule should show "entity not tracked"

  Scenario: Citi 48-month rule avoids blanket dates and Bilt shows lifetime fallback
    Given the churning date is "2026-12-03"
    And my wallet has a "Citi Custom Cash" opened on "2025-05-01"
    And my wallet has a "Bilt Blue Card" opened on "2026-01-15"
    When I am on the "Churning" page
    Then the "48-Month Rule" rule in "Citi" should not show "Next eligible"
    And the "Bilt Card 2.0 Welcome Bonus Eligibility" rule should show "no calendar reset date"
    Given my wallet has a completed welcome bonus for "Citi Custom Cash" on "2025-07-15"
    When I am on the "Churning" page
    Then the "48-Month Rule" rule in "Citi" should show "Product-specific 48mo rule"
    And the "48-Month Rule" rule in "Citi" should not show "Next eligible"

  Scenario: Missing opening date at 4/24 shows incomplete status instead of green Eligible
    Given the churning date is "2026-12-03"
    And my wallet has a "Chase Sapphire Preferred" opened on "2025-01-15"
    And my wallet has a "Chase Freedom Unlimited" opened on "2025-03-10"
    And my wallet has a "American Express Gold" opened on "2025-06-01"
    And my wallet has a "Citi Custom Cash" opened on "2025-09-20"
    And my wallet has a "Bilt Blue Card" opened on ""
    When I am on the "Churning" page
    Then the 5/24 section should show "5/24 status incomplete"
    And the 5/24 section should not show "Eligible for Chase"
    And the "Chase" issuer badge should be "Dates needed"
    And the "Chase" issuer badge should not be "Eligible"
    And the "Chase 5/24" rule should show "Add missing opening dates to confirm 5/24 eligibility."
