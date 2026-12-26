"use client";

import React, { useEffect, useState } from "react";
import { dateTimeLabel, localDateTimeLabel } from "../lib/finance/format";

export function LocalDateTime({ iso }: { iso: string }) {
  const utc = dateTimeLabel(iso);
  const [label, setLabel] = useState(utc);

  useEffect(() => {
    setLabel(localDateTimeLabel(iso));
  }, [iso]);

  return <time dateTime={iso} title={utc}>{label}</time>;
}
