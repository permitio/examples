// One place that checks what each demo user may do with the tasks. The tests run in order and
// share the server's task list: the editor adds "Learn Cypress", the moderator renames it, and
// the paid editors add and remove a task of their own.

const chooseUser = (name: string) => {
  cy.visit('/');
  // The picker is disabled until the users load from Permit.
  cy.get('#user-select').should('not.have.attr', 'aria-disabled');
  cy.get('#user-select').click();
  cy.contains('li', name).click();
  // Every role may read: the list loads.
  cy.contains('Learn Next.js').should('exist');
};

const addTask = (task: string) => {
  cy.get('button[aria-label="Add task"]').should('be.disabled');
  cy.get('input[placeholder="Task"]').type(task);
  cy.get('button[aria-label="Add task"]').should('not.be.disabled').click();
};

const editTask = (originalTask: string, edited: string) => {
  cy.contains(originalTask).should('exist').click();
  cy.get('input[aria-label="Task text"]').should('have.value', originalTask).clear().type(edited);
  cy.get('button[aria-label="Save"]').should('not.be.disabled').click();
};

const deleteTask = (task: string) => {
  cy.get(`button[aria-label="Delete ${task}"]`).should('not.be.disabled').click();
};

const markTask = (task: string) => {
  cy.get(`input[aria-label="Completed: ${task}"]`).should('not.be.disabled').click();
};

const isMarked = (task: string, marked: boolean) => {
  cy.get(`input[aria-label="Completed: ${task}"]`).should(marked ? 'be.checked' : 'not.be.checked');
};

describe('Task permissions by role', () => {
  it('shows only the user picker until a user is chosen', () => {
    cy.visit('/');
    cy.contains('Choose User');
    cy.get('input[placeholder="Task"]').should('not.exist');
  });

  it('lets a user (Equal Viewer) only read and mark tasks', () => {
    chooseUser('Equal Viewer');

    // Try to fail in add task
    addTask('Learn Cypress');
    cy.verifyForbiddenError();
    cy.contains('Learn Cypress').should('not.exist');

    // Try to fail in edit task
    editTask('Learn Next.js', 'Learn Cypress');
    cy.verifyForbiddenError();
    cy.get('button[aria-label="Cancel"]').click();
    cy.contains('Learn Cypress').should('not.exist');

    // Try to fail in delete task
    deleteTask('Learn Next.js');
    cy.verifyForbiddenError();
    cy.contains('Learn Next.js').should('exist');

    // Mark a task
    markTask('Learn Next.js');
    isMarked('Learn Next.js', false);
    cy.contains('forbidden').should('not.exist');
  });

  it('lets an editor (Donkey Editor) only add tasks', () => {
    chooseUser('Donkey Editor');

    // Add a task
    addTask('Learn Cypress');
    cy.contains('Learn Cypress').should('exist');

    // Try to fail in edit task
    editTask('Learn Cypress', 'Do not Learn Cypress');
    cy.verifyForbiddenError();
    cy.get('button[aria-label="Cancel"]').click();
    cy.contains('Do not Learn Cypress').should('not.exist');

    // Try to fail in delete task
    deleteTask('Learn Cypress');
    cy.verifyForbiddenError();
    cy.contains('Learn Cypress').should('exist');

    // Try to fail in mark task
    markTask('Learn Next.js');
    cy.verifyForbiddenError();
    isMarked('Learn Next.js', false);
  });

  it('lets a moderator (Goal Moderator) only edit tasks', () => {
    chooseUser('Goal Moderator');

    // Try to fail in add task
    addTask('Learn Cypress and Next.js');
    cy.verifyForbiddenError();
    cy.contains('Learn Cypress and Next.js').should('not.exist');

    // Edit a task
    editTask('Learn Cypress', 'Learn Cypress and Next.js');
    cy.contains('Learn Cypress and Next.js').should('exist');

    // Try to fail in delete task
    deleteTask('Learn Cypress and Next.js');
    cy.verifyForbiddenError();
    cy.contains('Learn Cypress and Next.js').should('exist');

    // Try to fail in mark task
    markTask('Learn Next.js');
    cy.verifyForbiddenError();
  });

  it('lets a paid editor (Penny Paid) change only the tasks she added', () => {
    chooseUser('Penny Paid');

    // Add a task: editors may
    addTask('Write the ABAC rule');
    cy.contains('Write the ABAC rule').should('exist');

    // Edit and mark her own task: the ABAC rule for paid users
    editTask('Write the ABAC rule', 'Test the ABAC rule');
    cy.contains('Test the ABAC rule').should('exist');
    markTask('Test the ABAC rule');
    isMarked('Test the ABAC rule', true);
    cy.contains('forbidden').should('not.exist');

    // Try to fail in delete another user's task
    deleteTask('Learn Next.js');
    cy.verifyForbiddenError();
    cy.contains('Learn Next.js').should('exist');

    // Try to fail in edit another user's task
    editTask('Learn Cypress and Next.js', 'Not my task');
    cy.verifyForbiddenError();
    cy.get('button[aria-label="Cancel"]').click();
    cy.contains('Not my task').should('not.exist');
  });

  it("keeps another paid editor (Percy Paid) off Penny Paid's task", () => {
    chooseUser('Percy Paid');

    // Try to fail in delete and mark a task Percy did not add
    deleteTask('Test the ABAC rule');
    cy.verifyForbiddenError();
    cy.contains('Test the ABAC rule').should('exist');
    markTask('Test the ABAC rule');
    cy.verifyForbiddenError();
    isMarked('Test the ABAC rule', true);

    // Penny deletes her own task
    chooseUser('Penny Paid');
    deleteTask('Test the ABAC rule');
    cy.contains('Test the ABAC rule').should('not.exist');
  });

  it('lets an admin (Thor Admin) add, edit, mark and delete tasks', () => {
    chooseUser('Thor Admin');

    addTask('Learn Cypress and Next.js and React');
    cy.contains('Learn Cypress and Next.js and React').should('exist');

    editTask(
      'Learn Cypress and Next.js and React',
      'Learn Cypress and Next.js and React and TypeScript',
    );
    cy.contains('Learn Cypress and Next.js and React and TypeScript').should('exist');

    deleteTask('Learn Cypress and Next.js and React and TypeScript');
    cy.contains('Learn Cypress and Next.js and React and TypeScript').should('not.exist');
    deleteTask('Learn Cypress and Next.js');
    cy.contains('Learn Cypress and Next.js').should('not.exist');

    markTask('Learn Next.js');
    isMarked('Learn Next.js', true);
    cy.contains('forbidden').should('not.exist');
  });

  it('keeps denied changes off the server', () => {
    // After everything above, the list is the three starting tasks, as the admin left it.
    chooseUser('Equal Viewer');
    cy.get('input[aria-label^="Completed: "]').should('have.length', 3);
    isMarked('Learn Next.js', true);
  });
});
