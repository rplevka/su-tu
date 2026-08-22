import { Link } from 'react-router-dom'
import { Map, Activity, Users, Settings } from 'lucide-react'
import { NavBar } from '@/components/NavBar'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { useAuthStore } from '@/store/authStore'

// Placeholder metrics until the backend summary endpoint is connected.
const stats = [
  { label: 'Active Sessions', value: '12', icon: Activity, color: 'text-blue-500' },
  { label: 'Team Members', value: '8', icon: Users, color: 'text-green-500' },
  { label: 'Map Markers', value: '47', icon: Map, color: 'text-purple-500' },
  { label: 'Integrations', value: '3', icon: Settings, color: 'text-orange-500' },
]

export function DashboardPage() {
  const { user } = useAuthStore()

  return (
    <div className="min-h-screen bg-muted/30">
      <NavBar />
      <main className="mx-auto max-w-7xl px-6 py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold">
            Welcome back, {user?.displayName || user?.email || 'User'}!
          </h1>
          <p className="mt-1 text-muted-foreground">Here&apos;s an overview of your workspace.</p>
        </div>

        <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {stats.map((stat) => (
            <Card key={stat.label}>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  {stat.label}
                </CardTitle>
                <stat.icon className={`h-5 w-5 ${stat.color}`} />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stat.value}</div>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Your Profile</CardTitle>
              <CardDescription>Manage your account details</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-xl font-bold text-primary-foreground">
                  {(user?.displayName || user?.email || 'U').charAt(0).toUpperCase()}
                </div>
                <div>
                  <p className="font-semibold">{user?.displayName || 'User'}</p>
                  <p className="text-sm text-muted-foreground">{user?.email}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Quick Actions</CardTitle>
              <CardDescription>Jump to where you need to go</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <Button asChild className="w-full">
                <Link to="/map">
                  <Map className="mr-2 h-4 w-4" />
                  Open Map
                </Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  )
}
