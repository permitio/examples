import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { PermissionsProvider } from '@/lib/permissions';
import { UserProvider } from '@/lib/user';
import CategoryPage from '@/pages/category';
import HomePage from '@/pages/home';
import '@/styles.css';

const root = document.querySelector('#root');
if (root === null) throw new Error('index.html has no #root element');

createRoot(root).render(
  <StrictMode>
    <UserProvider>
      <PermissionsProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/categories/:categoryId" element={<CategoryPage />} />
          </Routes>
        </BrowserRouter>
      </PermissionsProvider>
    </UserProvider>
  </StrictMode>,
);
