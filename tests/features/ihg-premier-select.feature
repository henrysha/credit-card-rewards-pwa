Feature: IHG One Rewards Premier Select card in the catalog
  As a cardholder I want the catalog to include the new
  IHG One Rewards Premier Select card launched October 1, 2026

  Scenario: Catalog shows the IHG One Rewards Premier Select welcome offer
    Given I am on the "Catalog" page
    Then the "IHG One Rewards Premier Select Credit Card" catalog sign-up bonus should be 150000 points after 4000 spend in 3 months

  Scenario: Catalog shows the IHG One Rewards Premier Select key perks
    Given I am on the "Catalog" page
    When I click on the card "IHG One Rewards Premier Select Credit Card"
    Then I should see "IHG One Rewards Platinum Elite Status" perk
    And I should see "Anniversary Free Night" perk
    And I should see "$300 IHG Food & Beverage Rewards" perk
    And I should see "$200 Airline Statement Credit" perk
