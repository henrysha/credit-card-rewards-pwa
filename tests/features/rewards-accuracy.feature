Feature: Rewards Accuracy
  As a user I want to see accurate reward multipliers for granular categories

  Background:
    Given I open the app

  Scenario: Granular travel rewards mapping for Chase Sapphire Preferred
    Given I have added the "Chase Sapphire Preferred" card
    When I navigate to the "Dashboard"
    Then I should see "Travel Portal" in the best card section with "Chase Sapphire Preferred" and "5x" multiplier
    And I should see "Flights" in the best card section with "Chase Sapphire Preferred" and "2x" multiplier
    And I should see "Hotels" in the best card section with "Chase Sapphire Preferred" and "2x" multiplier
    And I should see "Rental Cars" in the best card section with "Chase Sapphire Preferred" and "2x" multiplier

  Scenario: Online vs Physical Grocery distinction
    Given I have added the "Chase Sapphire Preferred" card
    When I navigate to the "Dashboard"
    Then I should see "Online Groceries" in the best card section with "Chase Sapphire Preferred" and "3x" multiplier
    And I should not see "Groceries" in the best card section with "Chase Sapphire Preferred" and "3x" multiplier

  Scenario: Multi-card best card selection
    Given I have added the "Chase Sapphire Preferred" card
    And I have added the "American Express Gold" card
    When I navigate to the "Dashboard"
    Then I should see "Groceries" in the best card section with "American Express Gold" and "4x" multiplier
    And I should see "Dining" in the best card section with "American Express Gold" and "4x" multiplier
    And I should see "Travel Portal" in the best card section with "Chase Sapphire Preferred" and "5x" multiplier
    And I should see "Flights" in the best card section with "American Express Gold" and "3x" multiplier
    And I should see "Rental Cars" in the best card section with "Chase Sapphire Preferred" and "2x" multiplier
    And I should see "Hotels" in the best card section with "Chase Sapphire Preferred" and "2x" multiplier

  Scenario: Amex Gold flight bonus does not apply to other direct travel
    Given I have added the "American Express Gold" card
    When I navigate to the "Dashboard"
    Then I should see "Flights" in the best card section with "American Express Gold" and "3x" multiplier
    And I should see "Rental Cars" in the best card section with "American Express Gold" and "1x" multiplier
    And I should see "Hotels" in the best card section with "American Express Gold" and "1x" multiplier
    And I should see "Travel Portal" in the best card section with "American Express Gold" and "5x" multiplier

  Scenario: Chase Sapphire Reserve portal vs direct
    Given I have added the "Chase Sapphire Reserve" card
    When I navigate to the "Dashboard"
    Then I should see "Travel Portal" in the best card section with "Chase Sapphire Reserve" and "8x" multiplier
    And I should see "Flights" in the best card section with "Chase Sapphire Reserve" and "4x" multiplier
    And I should see "Hotels" in the best card section with "Chase Sapphire Reserve" and "4x" multiplier
    And I should see "Rental Cars" in the best card section with "Chase Sapphire Reserve" and "1x" multiplier

  Scenario: Amex Platinum flight bonus does not apply to other direct travel
    Given I have added the "American Express Platinum" card
    When I navigate to the "Dashboard"
    Then I should see "Flights" in the best card section with "American Express Platinum" and "5x" multiplier
    And I should see "Rental Cars" in the best card section with "American Express Platinum" and "1x" multiplier
    And I should see "Hotels" in the best card section with "American Express Platinum" and "1x" multiplier

  Scenario: Lyft vendor subcategory under Transit & Rideshare
    Given I have added the "Chase Sapphire Preferred" card
    When I navigate to the "Dashboard"
    Then I should see "Transit & Rideshare" on the dashboard
    When I click to expand the "Transit & Rideshare" category
    Then I should see the "Lyft" subcategory

  Scenario: Air travel and hotel bonuses stay scoped to those travel types
    Given I have added the "Citi Strata Premier" card
    When I navigate to the "Dashboard"
    Then I should see "Flights" in the best card section with "Citi Strata Premier" and "3x" multiplier
    And I should see "Hotels" in the best card section with "Citi Strata Premier" and "3x" multiplier
    And I should see "Rental Cars" in the best card section with "Citi Strata Premier" and "1x" multiplier

  Scenario: Everything Else shows highest catch-all card (issue #48)
    Given I have added the "Capital One Venture" card
    And I have added the "Chase Ink Business Preferred" card
    When I navigate to the "Dashboard"
    Then I should see "Everything Else" in the best card section with "Capital One Venture" and "2x" multiplier

  Scenario: Robinhood legal terms apply 3x to portal and catch-all purchases
    Given I have added the "Robinhood Gold Card" card
    When I navigate to the "Dashboard"
    Then I should see "Travel Portal" in the best card section with "Robinhood Gold Card" and "3x" multiplier
    And I should see "Everything Else" in the best card section with "Robinhood Gold Card" and "3x" multiplier

  Scenario: IHG Premier refreshed categories reach Best Card recommendations
    Given I have added the "IHG One Rewards Premier Credit Card" card
    When I navigate to the "Dashboard"
    Then I should see "Flights" in the best card section with "IHG One Rewards Premier Credit Card" and "5x" multiplier
    And I should see "Rental Cars" in the best card section with "IHG One Rewards Premier Credit Card" and "5x" multiplier
    And I should see "Groceries" in the best card section with "IHG One Rewards Premier Credit Card" and "5x" multiplier

  Scenario: IHG Premier Select dining and travel rates do not leak into the catch-all
    Given I have added the "IHG One Rewards Premier Select Credit Card" card
    When I navigate to the "Dashboard"
    Then I should see "Dining" in the best card section with "IHG One Rewards Premier Select Credit Card" and "6x" multiplier
    And I should see "Flights" in the best card section with "IHG One Rewards Premier Select Credit Card" and "6x" multiplier
    And I should see "Transit & Rideshare" in the best card section with "IHG One Rewards Premier Select Credit Card" and "6x" multiplier
    And I should see "Groceries" in the best card section with "IHG One Rewards Premier Select Credit Card" and "3x" multiplier
    And I should see "Gas" in the best card section with "IHG One Rewards Premier Select Credit Card" and "3x" multiplier
    And I should see "Everything Else" in the best card section with "IHG One Rewards Premier Select Credit Card" and "3x" multiplier

  Scenario: SKYPASS Select travel categories reach Best Card recommendations
    Given I have added the "SKYPASS Select Visa Signature" card
    When I navigate to the "Dashboard"
    Then I should see "Flights" in the best card section with "SKYPASS Select Visa Signature" and "2x" multiplier
    And I should see "Rental Cars" in the best card section with "SKYPASS Select Visa Signature" and "2x" multiplier

  Scenario Outline: Capital One Entertainment stays scoped to its booking platform
    Given I have added the "<card>" card
    When I navigate to the "Dashboard"
    Then I should see "Streaming" in the best card section with "<card>" and "2x" multiplier
    And I should see "Capital One Entertainment" in the best card section with "<card>" and "5x" multiplier

    Examples:
      | card                  |
      | Capital One Venture   |
      | Capital One Venture X |
