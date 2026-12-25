"use client";

import Image from "next/image";
import { BriefcaseBusiness } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

export default function BrandLogo({ className }: { className?: string }) {
  const [failed, setFailed] = useState(false);

  return (
    <span className={cn("relative inline-grid shrink-0 place-items-center overflow-hidden rounded-xl bg-white ring-1 ring-white/15", className)}>
      {failed ? (
        <BriefcaseBusiness size={20} className="text-orange-600" aria-hidden />
      ) : (
        <Image
          src="/logo.png"
          alt="JobSync"
          width={48}
          height={48}
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}
