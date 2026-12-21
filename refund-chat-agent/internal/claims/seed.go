package claims

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
)

// Customer is a made-up customer of the example. Region and Verification are what the refund policy
// reads: the region's limits, and whether the customer was verified by voice, which an exception needs.
type Customer struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Email        string `json:"email"`
	Phone        string `json:"phone"`
	Region       string `json:"region"`       // US, EU or APAC
	Country      string `json:"country"`      // shown, not decided on
	Verification string `json:"verification"` // how the contact center verified the caller: otp or voice
}

// Claim is a made-up dispute about one charge. DisputedUSD is the charge, in whole US dollars.
type Claim struct {
	ID          string `json:"id"`
	CustomerID  string `json:"customer_id"`
	Description string `json:"description"`
	DisputedUSD int    `json:"disputed_usd"`
}

// Seed is the example's customers and claims.
type Seed struct {
	Customers []Customer `json:"customers"`
	Claims    []Claim    `json:"claims"`
}

//go:embed seed.json
var seedJSON []byte

// DefaultSeed is the seed the server runs: five customers and their claims, one for each
// scenario (scenario 2's customer is in APAC, the region the policy has no rule for) and one for an exception the
// policy refuses (a customer verified by otp, not voice).
func DefaultSeed() Seed {
	var s Seed
	if err := json.Unmarshal(seedJSON, &s); err != nil {
		panic(fmt.Sprintf("the embedded seed.json does not parse: %v", err)) // a build-time file; the tests read it
	}
	return s
}

// regions are the regions a customer may be in. The policy has numbers for US and EU; APAC has
// none, so Permit denies refunds there.
var regions = []string{"US", "EU", "APAC"}

// check reports what is wrong with the seed: a duplicate id, a claim without its customer, a region
// or verification level the policy does not know, or a disputed amount that is not positive.
func (s Seed) check() error {
	var errs []error
	customers := map[string]bool{}
	for _, c := range s.Customers {
		if customers[c.ID] {
			errs = append(errs, fmt.Errorf("customer %s twice", c.ID))
		}
		customers[c.ID] = true
		if !slices.Contains(regions, c.Region) {
			errs = append(errs, fmt.Errorf("customer %s: region %q, not one of %v", c.ID, c.Region, regions))
		}
		if c.Verification != "otp" && c.Verification != "voice" {
			errs = append(errs, fmt.Errorf("customer %s: verification %q, not otp or voice", c.ID, c.Verification))
		}
	}
	claims := map[string]bool{}
	for _, c := range s.Claims {
		if claims[c.ID] {
			errs = append(errs, fmt.Errorf("claim %s twice", c.ID))
		}
		claims[c.ID] = true
		if !customers[c.CustomerID] {
			errs = append(errs, fmt.Errorf("claim %s: no customer %s", c.ID, c.CustomerID))
		}
		if c.DisputedUSD <= 0 {
			errs = append(errs, fmt.Errorf("claim %s: disputed amount %d is not positive", c.ID, c.DisputedUSD))
		}
	}
	return errors.Join(errs...)
}
