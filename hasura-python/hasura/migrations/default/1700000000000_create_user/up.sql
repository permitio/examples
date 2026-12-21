-- The users that sign up through the `signup` action. `animal` is what `/animals` lists.
CREATE TABLE public."user" (
    id serial PRIMARY KEY,
    email text NOT NULL UNIQUE,
    password text NOT NULL,
    animal text
);
