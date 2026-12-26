"use client";

import { Component, type ReactNode } from "react";

export class FinanceErrorBoundary extends Component<{ children: ReactNode; title: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.error("Finance view failed:", error.message); }
  render() {
    if (this.state.failed) return <section className="nf-card"><h2>{this.props.title} could not be displayed</h2>
      <p className="warning" role="alert">The data or calculation could not be verified. No missing value has been replaced with zero.</p>
      <button type="button" onClick={() => this.setState({ failed: false })}>Try again</button></section>;
    return this.props.children;
  }
}
