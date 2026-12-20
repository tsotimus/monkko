import { DocsLayout } from 'fumadocs-ui/layouts/docs'
import { RootProvider } from 'fumadocs-ui/provider/next'
import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import type { ReactNode } from 'react'
import { baseOptions } from '@/lib/layout.shared'
import { source } from '@/lib/source'
import './global.css'

const inter = Inter({
  subsets: ['latin'],
})

export const metadata: Metadata = {
  title: {
    default: 'Monkko',
    template: '%s | Monkko',
  },
  description: 'The modern MongoDB ODM.',
  keywords: ['MongoDB', 'ODM', 'TypeScript', 'Node.js', 'Database', 'Type Safety'],
  authors: [{ name: 'Monkko Team' }],
  creator: 'Monkko',
  publisher: 'Monkko',
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  metadataBase: new URL('https://monkko.dev'),
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: 'https://monkko.dev',
    title: 'Monkko - The Modern MongoDB ODM',
    description: 'The Modern MongoDB ODM',
    siteName: 'Monkko',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Monkko - The Modern MongoDB ODM',
    description: 'The Modern MongoDB ODM',
    creator: '@monkko_orm',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
}

const currentYear = new Date().getFullYear();

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.className} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <RootProvider>
          <DocsLayout
            tree={source.getPageTree()}
            {...baseOptions()}
            sidebar={{
              footer: (
                <p className="text-fd-muted-foreground text-xs">
                  MIT {currentYear} © Monkko.
                </p>
              ),
            }}
          >
            {children}
          </DocsLayout>
        </RootProvider>
      </body>
    </html>
  )
}
