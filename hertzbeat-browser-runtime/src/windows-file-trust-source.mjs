/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// Windows PowerShell 5.1 compiles this fixed type against the in-box .NET Framework.
export const windowsFileReader = String.raw`
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32.SafeHandles;

public static class HertzBeatLocalFile {
    const uint ReadControl = 0x20000, ReadAttributes = 0x80, GenericRead = 0x80000000;
    const uint ReadOnlyRights = GenericRead | 0x20000000 | 0x100000 | ReadControl | ReadAttributes | 0x20 | 0x08 | 0x01;
    const string Installer = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";

    [StructLayout(LayoutKind.Sequential)]
    struct FileInfo {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
        public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct SecurityAttributes {
        public int Length;
        public IntPtr Descriptor;
        public int InheritHandle;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateDirectory(string path, ref SecurityAttributes attributes);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInfo info);
    [DllImport("kernel32.dll")]
    static extern uint GetFileType(SafeFileHandle handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern uint GetFinalPathNameByHandle(SafeFileHandle handle, StringBuilder name, uint size, uint flags);
    [DllImport("advapi32.dll")]
    static extern uint GetSecurityInfo(SafeFileHandle handle, int type, uint flags, out IntPtr owner, out IntPtr group,
                                      out IntPtr dacl, out IntPtr sacl, out IntPtr descriptor);
    [DllImport("advapi32.dll")]
    static extern uint GetSecurityDescriptorLength(IntPtr descriptor);
    [DllImport("kernel32.dll")]
    static extern IntPtr LocalFree(IntPtr memory);

    static RawSecurityDescriptor Descriptor(SafeFileHandle handle) {
        IntPtr owner, group, dacl, sacl, sd;
        if (GetSecurityInfo(handle, 1, 5, out owner, out group, out dacl, out sacl, out sd) != 0)
            throw new IOException();
        try {
            if (sd == IntPtr.Zero || owner == IntPtr.Zero || dacl == IntPtr.Zero) throw new IOException();
            uint size = GetSecurityDescriptorLength(sd);
            if (size < 20 || size > 1048576) throw new IOException();
            byte[] bytes = new byte[size];
            Marshal.Copy(sd, bytes, 0, bytes.Length);
            return new RawSecurityDescriptor(bytes, 0);
        } finally { LocalFree(sd); }
    }

    static bool Trusted(string sid, string current) {
        return sid == current || sid == "S-1-5-18" || sid == "S-1-5-32-544" || sid == Installer;
    }

    static void CheckDescriptor(RawSecurityDescriptor sd, string current, string operation) {
        if ((sd.ControlFlags & ControlFlags.DiscretionaryAclPresent) == 0 || sd.DiscretionaryAcl == null)
            throw new UnauthorizedAccessException();
        if (operation == "session-directory") {
            CommonAce own = sd.DiscretionaryAcl.Count == 1 ? sd.DiscretionaryAcl[0] as CommonAce : null;
            if ((sd.ControlFlags & ControlFlags.DiscretionaryAclProtected) == 0 || sd.Owner.Value != current ||
                own == null || own.AceType != AceType.AccessAllowed || own.IsCallback || own.SecurityIdentifier.Value != current ||
                own.AceFlags != (AceFlags.ObjectInherit | AceFlags.ContainerInherit) || own.AccessMask != (int)FileSystemRights.FullControl)
                throw new UnauthorizedAccessException();
            return;
        }
        List<KeyValuePair<string,uint>> grants = new List<KeyValuePair<string,uint>>();
        uint denied = 0;
        foreach (GenericAce entry in sd.DiscretionaryAcl) {
            bool childrenOnly = (entry.AceFlags & AceFlags.InheritOnly) != 0;
            if (childrenOnly && operation != "private-directory") continue;
            CommonAce ace = entry as CommonAce;
            if (ace == null || ace.IsCallback) throw new UnauthorizedAccessException();
            uint mask = unchecked((uint)ace.AccessMask);
            if (ace.AceType == AceType.AccessDenied) {
                if (!childrenOnly) denied |= mask;
                continue;
            }
            if (ace.AceType != AceType.AccessAllowed) throw new UnauthorizedAccessException();
            string sid = ace.SecurityIdentifier.Value;
            if (childrenOnly && (sid == "S-1-3-0" || sid == "S-1-3-4" || sid == sd.Owner.Value)) continue;
            grants.Add(new KeyValuePair<string,uint>(sid, mask));
        }
        CheckAccess(sd.Owner.Value, current, operation, grants, denied);
    }

    public static void CheckAccess(string owner, string current, string operation, IEnumerable<KeyValuePair<string,uint>> entries, uint denied) {
        bool privateOnly = operation == "private-file" || operation == "private-directory";
        if (!Trusted(owner, current) || (privateOnly && owner != current)) throw new UnauthorizedAccessException();
        uint ownerRights = 0;
        // Ancestors may allow creation of siblings. Replacing or modifying an existing component is denied.
        uint allowed = operation == "ancestor" ? ReadOnlyRights | 0x02u | 0x04u : ReadOnlyRights;
        foreach (KeyValuePair<string,uint> entry in entries) {
            string sid = entry.Key == "S-1-3-4" ? owner : entry.Key; // OWNER RIGHTS
            uint mask = entry.Value;
            if (sid == current) ownerRights |= mask;
            else if (privateOnly ? mask != 0 : !Trusted(sid, current) && (mask & ~allowed) != 0)
                throw new UnauthorizedAccessException();
        }
        // A private descriptor must prove owner access even in the presence of group denies.
        const uint read = GenericRead | 0x10000000u | 1u, write = 0x40000000u | 0x10000000u | 2u;
        if (privateOnly && ((ownerRights & read) == 0 || (denied & read) != 0)) throw new UnauthorizedAccessException();
        if (operation == "private-file" && ((ownerRights & write) == 0 || (denied & write) != 0)) throw new UnauthorizedAccessException();
    }

    static string Inspect(string path, string operation, int limit, string current, List<SafeFileHandle> heldParents = null) {
        bool directory = operation == "ancestor" || operation == "directory" || operation == "private-directory" || operation == "session-directory";
        bool hashFile = operation == "sha256" || operation == "proxy-digest";
        bool read = operation == "source" || operation == "private-file" || hashFile;
        // OPEN_EXISTING, OPEN_REPARSE_POINT and BACKUP_SEMANTICS permit read-only inspection of a directory itself.
        uint access = read ? GenericRead : ReadControl | ReadAttributes;
        uint share = read ? 1u : 7u;
        // Keep ancestors open for traversal without FILE_SHARE_DELETE until the pathname consumer finishes.
        if (heldParents != null) { access |= 0x20u; share = 3u; }
        SafeFileHandle handle = CreateFile(path, access, share, IntPtr.Zero, 3, 0x00200000u | 0x02000000u, IntPtr.Zero);
        try {
            FileInfo info;
            if (handle.IsInvalid || GetFileType(handle) != 1 || !GetFileInformationByHandle(handle, out info) ||
                (info.Attributes & 0x400) != 0 || ((info.Attributes & 0x10) != 0) != directory) throw new IOException();
            // Bind the checked object to the local DOS pathname, including every ancestor.
            StringBuilder name = new StringBuilder(path.Length + 8);
            uint length = GetFinalPathNameByHandle(handle, name, (uint)name.Capacity, 0);
            if (length == 0 || length >= name.Capacity ||
                !String.Equals(name.ToString(), @"\\?\" + path, StringComparison.OrdinalIgnoreCase)) throw new IOException();
            CheckDescriptor(Descriptor(handle), current, operation);
            if (!read) {
                if (heldParents != null) { heldParents.Add(handle); handle = null; }
                return "OK";
            }
            if (!hashFile && info.Links != 1) throw new IOException();
            using (FileStream file = new FileStream(handle, FileAccess.Read)) {
                long size = file.Length;
                if (size > limit) throw new IOException();
                if (hashFile) {
                    string digest;
                    using (SHA256 hash = SHA256.Create()) digest = BitConverter.ToString(hash.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
                    // Keep FILE_SHARE_READ through both CreateProcess calls (capabilities and authenticated stdio).
                    if (operation == "proxy-digest") {
                        Console.WriteLine(digest);
                        Console.Out.Flush();
                        if (Console.ReadLine() != "started") throw new IOException();
                    }
                    return digest;
                }
                using (BinaryReader reader = new BinaryReader(file)) {
                    byte[] data = reader.ReadBytes(checked((int)size));
                    if (data.Length != size || file.ReadByte() != -1) throw new IOException();
                    return Convert.ToBase64String(data);
                }
            }
        } finally { if (handle != null) handle.Dispose(); }
    }

    // Supply the protected, inheritable DACL at creation. CreateDirectoryW fails if the name already exists.
    static string CreateSession(string path, string current) {
        RawSecurityDescriptor sd = new RawSecurityDescriptor("O:" + current + "D:P(A;OICI;FA;;;" + current + ")");
        byte[] bytes = new byte[sd.BinaryLength];
        sd.GetBinaryForm(bytes, 0);
        GCHandle pinned = GCHandle.Alloc(bytes, GCHandleType.Pinned);
        try {
            SecurityAttributes attributes = new SecurityAttributes();
            attributes.Length = Marshal.SizeOf(typeof(SecurityAttributes));
            attributes.Descriptor = pinned.AddrOfPinnedObject();
            if (!CreateDirectory(path, ref attributes)) throw new IOException();
        } finally { pinned.Free(); }
        try { return Inspect(path, "session-directory", 0, current); }
        catch { Directory.Delete(path, false); throw; }
    }

    public static string Read(string path, string operation, int limit) {
        string root = Path.GetPathRoot(path);
        DriveInfo drive = new DriveInfo(root);
        if (drive.DriveType != DriveType.Fixed && drive.DriveType != DriveType.Removable && drive.DriveType != DriveType.Ram)
            throw new IOException();
        // Check ancestors from the drive down before trusting a later pathname open (including CreateProcess).
        Stack<string> parents = new Stack<string>();
        DirectoryInfo containing = Directory.GetParent(path);
        for (DirectoryInfo dir = containing; dir != null; dir = dir.Parent) parents.Push(dir.FullName);
        bool binary = operation == "executable" || operation == "sha256" || operation == "proxy-digest";
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) {
            string current = identity.User.Value;
            bool session = operation == "session-directory";
            List<SafeFileHandle> held = session || operation == "proxy-digest" ? new List<SafeFileHandle>() : null;
            try {
                foreach (string parent in parents)
                    Inspect(parent, (binary || session) && parent == containing.FullName ? "directory" : "ancestor", 0, current, held);
                return session ? CreateSession(path, current) : Inspect(path, operation, limit, current);
            } finally { if (held != null) foreach (SafeFileHandle h in held) h.Dispose(); }
        }
    }
}
`;
