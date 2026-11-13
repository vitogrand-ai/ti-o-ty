import { useEffect, useState } from "react";
import { toDataURL } from "qrcode";

export function QrCode({
  value,
  label,
  size = 144,
}: {
  value: string;
  label: string;
  size?: number;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let live = true;
    setUrl("");
    void toDataURL(value, {
      width: 192,
      margin: 2,
      errorCorrectionLevel: "M",
    }).then((u) => {
      if (live) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [value]);
  return url ? (
    <figure className="my-2" style={{ width: size }}>
      <img src={url} alt={label} width={size} height={size} />
      <figcaption
        className={size < 100 ? "text-[9px] leading-tight" : "text-xs"}
      >
        {label}
      </figcaption>
    </figure>
  ) : null;
}
