export interface Blog {
  title: string;
  description: string;
  author: string;
  img: string;
  path: string;
}

const DESCRIPTION =
  'Lorem, ipsum dolor sit amet consectetur adipisicing elit. Labore similique nulla earum ' +
  'accusamus veniam facere culpa ipsa, placeat autem harum impedit porro debitis molestiae ' +
  'blanditiis deserunt dignissimos veritatis! Dicta, nam?';

/** The four sample posts. The list page and each post's layout read their titles from here. */
const blogsData: readonly Blog[] = [
  {
    title: 'first blog',
    description: DESCRIPTION,
    author: 'editor@example.com',
    img: '/images/akin-cakiner-9cIkK-hLD9k-unsplash.jpg',
    path: '/blog/first',
  },
  {
    title: 'second blog',
    description: DESCRIPTION,
    author: 'editor@example.com',
    img: '/images/don-h-emg8puH9Smc-unsplash.jpg',
    path: '/blog/second',
  },
  {
    title: 'third blog',
    description: DESCRIPTION,
    author: 'editor@example.com',
    img: '/images/halfcut-pokemon-WrUGh2DXfiw-unsplash.jpg',
    path: '/blog/third',
  },
  {
    title: 'fourth blog',
    description: DESCRIPTION,
    author: 'editor@example.com',
    img: '/images/janis-fasel-gmLhKk7Djhk-unsplash.jpg',
    path: '/blog/fourth',
  },
];

export default blogsData;
