import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/design-system/components'

interface Props {
  children: ReactNode
  onResetToHub?: () => void
}

interface State {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ForgeStudio] Uncaught UI error:', error, info.componentStack)
  }

  private handleRecover = () => {
    this.setState({ hasError: false, message: '' })
    this.props.onResetToHub?.()
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div
        role="alert"
        className="flex h-full min-h-[320px] flex-col items-center justify-center gap-4 p-8 text-center bg-[var(--background)] text-[var(--foreground)]"
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--danger-muted-bg)] text-[var(--danger)]">
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="max-w-md space-y-1">
          <h2 className="text-lg font-semibold">Something went wrong in this studio</h2>
          <p className="text-sm text-[var(--muted-foreground)]">{this.state.message}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {this.props.onResetToHub && (
            <Button variant="primary" onClick={this.handleRecover}>
              Return to Project Hub
            </Button>
          )}
          <Button variant="secondary" onClick={() => window.location.reload()}>
            Reload Workspace
          </Button>
        </div>
      </div>
    )
  }
}
