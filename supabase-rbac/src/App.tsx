import { BrowserRouter, Route, Routes } from 'react-router';
import '@/App.css';
import Auth from '@/auth/auth';
import Todo from '@/todo/todo';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Todo />} />
        <Route path="/auth" element={<Auth />} />
      </Routes>
    </BrowserRouter>
  );
}
