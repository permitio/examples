-- The demo database. PostgreSQL runs this once, when the postgres volume is new.
-- The app reaches these tables only through Trino, which asks the Permit PDP before every query.

CREATE TABLE projects (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    description TEXT,
    status VARCHAR(50) NOT NULL DEFAULT 'active',
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE tasks (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title VARCHAR(300) NOT NULL,
    description TEXT,
    status VARCHAR(50) NOT NULL DEFAULT 'todo',
    priority VARCHAR(50) NOT NULL DEFAULT 'medium',
    assigned_to VARCHAR(100),
    created_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO projects (id, name, description, status, created_by) VALUES
    (1, 'Website Redesign', 'Modernize the company website with a new UI and UX', 'active', 'admin'),
    (2, 'Mobile App', 'Build the mobile app for iOS and Android', 'active', 'admin'),
    (3, 'API Integration', 'Integrate the billing and shipping APIs', 'planning', 'admin'),
    (4, 'Data Warehouse', 'Move the reporting tables to the new warehouse', 'completed', 'admin');

INSERT INTO tasks (id, project_id, title, description, status, priority, assigned_to, created_by)
VALUES
    (1, 1, 'Design homepage mockup', 'Create the responsive homepage design', 'done', 'high', 'bob', 'admin'),
    (2, 1, 'Implement navigation', 'Build the main navigation component', 'in_progress', 'high', 'bob', 'admin'),
    (3, 1, 'Add contact form', 'Create and style the contact form', 'todo', 'medium', 'alice', 'admin'),
    (4, 2, 'Set up the project', 'Initialize the React Native project', 'done', 'high', 'bob', 'admin'),
    (5, 2, 'User authentication', 'Implement sign-in and sign-up', 'in_progress', 'urgent', 'bob', 'admin'),
    (6, 3, 'API research', 'Compare the available billing APIs', 'todo', 'medium', 'alice', 'admin'),
    (7, 4, 'Export old reports', 'Export the reports from the old database', 'done', 'low', 'alice', 'admin');

-- The rows above set their ids, so move the sequences past them.
SELECT setval('projects_id_seq', (SELECT MAX(id) FROM projects));
SELECT setval('tasks_id_seq', (SELECT MAX(id) FROM tasks));
