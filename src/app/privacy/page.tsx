import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME } from "@/lib/app-name";

export const metadata: Metadata = { title: `Privacy · ${APP_NAME}` };

const PERMISSIONS_URL = "https://myaccount.google.com/permissions";

/** Readable without signing in. Keep it true: change it when what is read, sent or stored changes. */
export default function PrivacyPage() {
  return (
    // The body doesn't scroll in this app, so the page scrolls itself.
    <main className="h-dvh overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-10 px-5 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        <Link
          href="/"
          className="hover-dim flex min-h-11 items-center self-start text-subtle"
        >
          ‹ {APP_NAME}
        </Link>

        <article lang="th" className="flex flex-col gap-5">
          <h1 className="text-2xl font-semibold">ความเป็นส่วนตัว</h1>
          <Part title="แอปอ่านอะไรบ้าง">
            <li>Google Sheet การเงินของคุณที่แอปสร้างให้ แอปมองไม่เห็นไฟล์อื่นใน Drive</li>
            <li>
              Google Calendar เฉพาะเมื่อคุณกดเชื่อมต่อเอง: อ่านอย่างเดียว
              เฉพาะกิจกรรมของคุณในปฏิทินหลัก
            </li>
            <li>ชื่อและอีเมลจากบัญชี Google ที่ใช้เข้าสู่ระบบ</li>
            <li>ข้อความ รูปสลิป และ statement ที่คุณส่งในแชท</li>
          </Part>
          <Part title="ส่งไปที่ไหน">
            <li>
              ข้อความ ไฟล์ที่คุณส่ง และข้อมูลจากชีตกับปฏิทินเท่าที่ต้องใช้ตอบ จะถูกส่งให้ Claude (AI
              ของบริษัท Anthropic) เพื่อเขียนคำตอบ
            </li>
            <li>ไม่ขายข้อมูล และไม่ใช้ทำโฆษณา</li>
          </Part>
          <Part title="เก็บไว้ที่ไหน">
            <li>
              ข้อมูลการเงิน: ใน Google Sheet ของคุณเท่านั้น ยกเว้นสำเนาคำตอบชั่วคราวด้านล่าง
            </li>
            <li>ประวัติแชทและตัวเลขล่าสุดในหน้า Overview: ในเครื่องของคุณ</li>
            <li>
              สำเนารูปและ PDF ที่คุณส่ง (ไว้เปิดดูในแชท): ในเครื่องของคุณเท่านั้น PDF
              ที่มีรหัสผ่านยังล็อกอยู่และแอปไม่เก็บรหัสผ่าน แต่รูปเล็กของหน้าแรกจะเห็นได้ในแชท
            </li>
            <li>
              กิจกรรมในปฏิทิน: แอปไม่เก็บไว้
              ชื่อกิจกรรมจะอยู่ในชีตของคุณได้เฉพาะเป็นโน้ตของรายการที่เกี่ยวข้อง
              และอาจอยู่ในคำตอบในแชท
            </li>
            <li>การเข้าสู่ระบบ Google: ในคุกกี้ที่เข้ารหัสในเครื่องของคุณ</li>
            <li>
              บนเซิร์ฟเวอร์ของแอป: ชื่อและอีเมล (เข้ารหัส) กับเครดิต AI และยอดที่ใช้
              เจ้าของแอปเห็นข้อมูลส่วนนี้ และจดการเปลี่ยนแปลงเครดิตไว้ในชีตของตัวเอง
              แต่ไม่เห็นแชทหรือข้อมูลการเงินของคุณ
            </li>
            <li>
              สำเนาคำตอบล่าสุดจาก AI (เข้ารหัส อาจมียอดเงินและชื่อร้าน):
              พักไว้บนเซิร์ฟเวอร์ของแอปเผื่อคุณสลับแอประหว่างรอ ลบเมื่อเครื่องของคุณได้รับแล้ว
              หรือภายใน 15 นาที
            </li>
            <li>
              บันทึกข้อผิดพลาดของเซิร์ฟเวอร์ (เก็บไว้ช่วงสั้น ๆ): เกิดอะไรผิดพลาดและเมื่อไหร่ เช่น
              การเชื่อมต่อหลุด ไม่มีข้อความแชทของคุณ
            </li>
          </Part>
          <Part title="ยกเลิกการเข้าถึง">
            <li>หยุดให้แอปอ่านปฏิทินได้ที่เมนู: กด “Turn off” ข้าง Google Calendar</li>
            <li>
              ยกเลิกได้ทุกเมื่อที่{" "}
              <PermissionsLink>หน้าสิทธิ์ของบัญชี Google</PermissionsLink>{" "}
              ซึ่งจะยกเลิกทั้งปฏิทินและชีต จนกว่าคุณจะเข้าสู่ระบบอีกครั้ง
            </li>
            <li>ชีตเป็นของคุณ ลบได้เองใน Google Drive</li>
            <li>
              ลบแชทพร้อมสำเนารูปและ PDF ในเครื่องได้ที่เมนู “Clear chat on this phone”
            </li>
            <li>อยากให้ลบชื่อและอีเมลออกจากแอป บอกคนที่เชิญคุณ</li>
          </Part>
        </article>

        <article lang="en" className="flex flex-col gap-5">
          <h1 className="text-2xl font-semibold">Privacy</h1>
          <Part title="What the app reads">
            <li>
              The finance Google Sheet it made for you. It can&apos;t see your
              other Drive files.
            </li>
            <li>
              Your Google Calendar, only if you connect it: read only, your own
              events, main calendar.
            </li>
            <li>The name and email of the Google account you sign in with.</li>
            <li>The messages, slips and statements you send in the chat.</li>
          </Part>
          <Part title="Where it is sent">
            <li>
              Your messages and files, and what is needed from your sheet and
              calendar, are sent to Claude (Anthropic&apos;s AI) to write the
              replies.
            </li>
            <li>Nothing is sold or used for ads.</li>
          </Part>
          <Part title="Where it is kept">
            <li>
              Money data: only in your own Google Sheet, except the short-lived
              copy of a reply described below.
            </li>
            <li>
              Chat history and the last Overview numbers: on your own device.
            </li>
            <li>
              Copies of the photos and PDFs you send, to look at in the chat:
              only on your own device. A PDF with a password stays locked and
              the password isn&apos;t kept, but a small picture of its first
              page shows in the chat.
            </li>
            <li>
              Calendar events: not kept by the app. An event&apos;s name can end
              up in your sheet only as the note on a payment it belongs to, and
              in replies in your chat.
            </li>
            <li>Your Google sign-in: in an encrypted cookie on your device.</li>
            <li>
              On the app&apos;s server: your name and email (encrypted), your AI
              credit and how much was used, plus totals of what everyone&apos;s
              AI use together was for (such as photos or statements). The
              app&apos;s owner sees these and keeps a record of credit changes
              in their own sheet, but can&apos;t see your chat or money data.
            </li>
            <li>
              A copy of a reply that was just written (encrypted; it can include
              amounts and shop names): on the app&apos;s server, in case you
              switch apps while waiting. Deleted once your device has it, or
              within 15 minutes.
            </li>
            <li>
              The server&apos;s error log, kept for a short time: what went
              wrong and when, such as a dropped connection. Not your chat
              messages.
            </li>
          </Part>
          <Part title="Removing access">
            <li>
              Stop the app reading your calendar: “Turn off” next to Google
              Calendar in the menu.
            </li>
            <li>
              Any time on your{" "}
              <PermissionsLink>Google account permissions page</PermissionsLink>
              . This removes both the calendar and the sheet, until you sign in
              again.
            </li>
            <li>The sheet is yours: delete it in Google Drive if you like.</li>
            <li>
              Clear the chat on your device, with its copies of photos and PDFs,
              from the menu: “Clear chat on this phone”.
            </li>
            <li>
              To have your name and email removed from the app, ask the person
              who invited you.
            </li>
          </Part>
        </article>
      </div>
    </main>
  );
}

function Part({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h2 className="font-semibold">{title}</h2>
      <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-foreground/90">
        {children}
      </ul>
    </section>
  );
}

function PermissionsLink({ children }: { children: React.ReactNode }) {
  return (
    <a
      href={PERMISSIONS_URL}
      target="_blank"
      rel="noreferrer"
      className="underline"
    >
      {children}
    </a>
  );
}
