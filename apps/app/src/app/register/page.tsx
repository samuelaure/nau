'use client'

export const dynamic = 'force-dynamic'

import { useState, Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { registerAction } from '../auth-actions'

const DEFAULT_REDIRECT = process.env['NEXT_PUBLIC_APP_URL'] ?? 'https://app.9nau.com'

function RegisterForm() {
  const searchParams = useSearchParams()
  const inviteToken = searchParams.get('invite') ?? ''
  const redirectUri = searchParams.get('redirect_uri') ?? DEFAULT_REDIRECT

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  if (!inviteToken) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[radial-gradient(circle_at_top_right,#0f172a,#000)] text-white p-4">
        <div className="w-full max-w-md bg-white/[0.03] border border-white/[0.06] rounded-2xl p-10 text-center">
          <span className="font-extrabold text-2xl tracking-tight">9naŭ</span>
          <h1 className="text-xl font-bold mt-6 mb-3">Invite required</h1>
          <p className="text-white/50 text-sm mb-6">
            naŭ is currently by invitation only. Ask your workspace owner for an invite link.
          </p>
          <Link href="/login" className="text-indigo-400 hover:underline text-sm">
            Already have an account? Sign in
          </Link>
        </div>
        <div className="absolute top-[20%] left-1/2 -translate-x-1/2 w-[500px] h-[500px] bg-indigo-500/10 blur-[120px] -z-10 rounded-full pointer-events-none" />
      </div>
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const result = await registerAction(email, password, name, inviteToken)
      if (!result.ok) {
        setError(result.message)
        return
      }
      window.location.href = redirectUri
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const loginHref = `/login?redirect_uri=${encodeURIComponent(redirectUri)}`

  return (
    <div className="min-h-screen flex items-center justify-center bg-[radial-gradient(circle_at_top_right,#0f172a,#000)] text-white p-4">
      <div className="w-full max-w-md bg-white/[0.03] border border-white/[0.06] rounded-2xl p-10">
        <div className="text-center mb-8">
          <span className="font-extrabold text-2xl tracking-tight">9naŭ</span>
          <p className="text-white/50 text-sm mt-2">You&apos;ve been invited to join naŭ.</p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="name" className="text-sm font-medium text-white/80">
              Full Name
            </label>
            <input
              id="name"
              type="text"
              placeholder="John Doe"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="rounded-lg bg-white/5 border border-white/10 px-4 py-2.5 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="email" className="text-sm font-medium text-white/80">
              Email Address
            </label>
            <input
              id="email"
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="rounded-lg bg-white/5 border border-white/10 px-4 py-2.5 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="password" className="text-sm font-medium text-white/80">
              Password
            </label>
            <input
              id="password"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              className="rounded-lg bg-white/5 border border-white/10 px-4 py-2.5 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {error && <p className="text-red-400 text-sm">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 bg-indigo-500 hover:bg-indigo-400 text-white font-semibold px-6 py-3 rounded-xl transition-colors disabled:opacity-60 mt-1 h-12"
          >
            {loading ? <Loader2 size={18} className="animate-spin" /> : 'Create Account'}
          </button>

          <p className="text-center text-white/50 text-sm mt-2">
            Already have an account?{' '}
            <Link href={loginHref} className="text-indigo-400 hover:underline">
              Sign in
            </Link>
          </p>
        </form>
      </div>

      <div className="absolute top-[20%] left-1/2 -translate-x-1/2 w-[500px] h-[500px] bg-indigo-500/10 blur-[120px] -z-10 rounded-full pointer-events-none" />
    </div>
  )
}

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  )
}
