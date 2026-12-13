declare global {
  namespace Cypress {
    interface Chainable {
      verifyForbiddenError: typeof verifyForbiddenError;
    }
  }
}

// This command verifies that the error message is displayed, then closes it.
// Run it from everywhere with cy.verifyForbiddenError()
const verifyForbiddenError = () => {
  cy.contains('forbidden').should('exist');
  cy.get('button[aria-label="Close"]').click();
  cy.contains('forbidden').should('not.exist');
};

Cypress.Commands.add('verifyForbiddenError', verifyForbiddenError);

export {};
