Feature: Annual fee overview
  Scenario: My Cards summarizes active accounts and their expected fee dates
    Given the rewards date is "2026-12-11"
    And the following accounts are saved for the annual fee overview:
      | template                 | nickname      | status          | fee date   |
      | chase-sapphire-preferred | Fee due today | active          | 2026-12-11 |
      | chase-sapphire-preferred | Another card  | active          | 2027-01-20 |
      | chase-sapphire-reserve   | Premium card  | active          | 2027-01-07 |
      | chase-freedom-flex       | Free card     | active          | 2026-12-11 |
      | chase-sapphire-reserve   | Closed card   | closed          | 2026-12-11 |
      | chase-sapphire-reserve   | Old product   | product-changed | 2026-12-11 |
    When I navigate to the "Cards"
    Then the annual fee overview should show "$985 / year" and "Dec 11, 2026 · $95"
    And the annual fee overview should show "Fee due today · Today"
    When I expand the annual fee timeline
    Then the fee timeline should show "December 2026: $95"
    And the fee timeline should show "January 2027: $890"
    And the fee breakdown should list "Premium card" with "$795" and "Jan 7, 2027"
    And the fee breakdown should list "Free card" with "$0" and "No annual fee"
    And the fee breakdown should exclude "Closed card" and "Old product"
    When the PWA resumes on "2026-12-12"
    Then the annual fee overview should show "$985 / year" and "Jan 7, 2027 · $795"
    And the annual fee overview should show "Premium card · In 26 days"

  Scenario: No-fee accounts do not generate an upcoming charge
    Given the rewards date is "2026-12-11"
    And the following accounts are saved for the annual fee overview:
      | template           | nickname  | status | fee date   |
      | chase-freedom-flex | Free card | active | 2026-12-11 |
    When I navigate to the "Cards"
    Then the annual fee overview should show "$0 / year" and "No annual fees due"
    When I expand the annual fee timeline
    Then the fee breakdown should list "Free card" with "$0" and "No annual fee"

  Scenario: A paid card with no saved date still counts toward the annual total
    Given the rewards date is "2026-12-11"
    And the following accounts are saved for the annual fee overview:
      | template                 | nickname    | status | fee date |
      | chase-sapphire-preferred | Undated fee | active |          |
    When I navigate to the "Cards"
    Then the annual fee overview should show "$95 / year" and "No fee dates set"
    When I expand the annual fee timeline
    Then the fee breakdown should list "Undated fee" with "$95" and "Date not set"
